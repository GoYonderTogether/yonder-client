#import "AppleResourceAttachment.h"
#import "AppleWriteConfirm.h"
#import "MacConnectorEvents.h"

static NSString *const Mail = @"com.apple.mail";

extern "C" int32_t yonder_apple_mail_status(bool prompt, bool start) {
    @autoreleasepool { return YonderAutomationStatus(Mail, prompt, start); }
}

static NSAppleEventDescriptor *inboxMessage(DescType form, int32_t value) {
    return YonderEventObject('mssg', form, [NSAppleEventDescriptor descriptorWithInt32:value],
        YonderEventProperty(nil, 'inmb'));
}

static NSData *mailVersionData(NSDictionary *row) {
    return [NSJSONSerialization dataWithJSONObject:@[row[@"id"], row[@"subject"], row[@"sender"],
        row[@"receivedAt"], row[@"read"], row[@"flagged"]] options:0 error:nil];
}

static NSDictionary *messageFields(NSAppleEventDescriptor *message, OSStatus *status, bool detail) {
    int32_t identifier = YonderEventRead(Mail, message, 'ID  ', status).int32Value;
    if (identifier <= 0 || *status != noErr) return nil;
    NSString *subject = YonderEventRead(Mail, message, 'subj', status).stringValue;
    if (*status != noErr) return nil;
    NSString *sender = YonderEventRead(Mail, message, 'sndr', status).stringValue;
    if (*status != noErr) return nil;
    NSDate *time = YonderEventRead(Mail, message, 'rdrc', status).dateValue;
    if (*status != noErr) return nil;
    BOOL read = YonderEventRead(Mail, message, 'isrd', status).booleanValue;
    if (*status != noErr) return nil;
    BOOL flagged = YonderEventRead(Mail, message, 'isfl', status).booleanValue;
    if (*status != noErr) return nil;
    NSMutableDictionary *row = [@{
        @"id": [@(identifier) stringValue], @"subject": YonderText(subject, 320), @"sender": YonderText(sender, 320),
        @"receivedAt": time ? [[NSISO8601DateFormatter new] stringFromDate:time] : NSNull.null,
        @"read": @(read), @"flagged": @(flagged),
    } mutableCopy];
    if (detail) {
        NSData *data = mailVersionData(row);
        uint8_t hash[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256(data.bytes, (CC_LONG)data.length, hash);
        row[@"version"] = YonderHashHex(hash);
    }
    return row;
}

extern "C" void yonder_apple_mail_execute(bool read, const char *input, void *context, YonderAppleReply reply) {
    NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
        [NSData dataWithBytes:input length:strlen(input)] options:0 error:nil];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        if (yonder_apple_mail_status(false, false) != AppleGranted) { reply(context, ApplePermissionDenied, nullptr, 0); return; }
        OSStatus status = noErr;
        if (read) {
            NSAppleEventDescriptor *item = inboxMessage(formUniqueID, [args[@"id"] intValue]);
            NSMutableDictionary *row = [messageFields(item, &status, true) mutableCopy];
            if (!row) { reply(context, YonderAutomationError(status), nullptr, 0); return; }
            NSString *body = YonderEventRead(Mail, item, 'ctnt', &status).stringValue;
            if (status != noErr) { reply(context, YonderAutomationError(status), nullptr, 0); return; }
            row[@"body"] = YonderText(body, 7000);
            row[@"truncated"] = @(body.length > 7000);
            YonderReplyJSON(context, reply, @{@"kind": @"apple_mail_read", @"message": row});
            return;
        }
        NSInteger total = YonderEventSend(Mail, kAECoreSuite, kAECountElements,
            @{ @(keyDirectObject): YonderEventProperty(nil, 'inmb'),
               @(keyAEObjectClass): [NSAppleEventDescriptor descriptorWithTypeCode:'mssg'] }, &status).int32Value;
        if (status != noErr) { reply(context, YonderAutomationError(status), nullptr, 0); return; }
        NSString *term = args[@"query"];
        NSUInteger skip = [args[@"offset"] unsignedIntegerValue];
        NSUInteger limit = YonderListLimit(args);
        NSMutableArray *rows = [NSMutableArray array];
        bool more = false;
        for (int32_t index = 1; index <= MIN(total, 200); ++index) {
            NSAppleEventDescriptor *item = inboxMessage(formAbsolutePosition, index);
            NSString *subject = YonderEventRead(Mail, item, 'subj', &status).stringValue;
            if (status != noErr) {
                if (YonderAutomationError(status) == AppleNotFound) continue;
                reply(context, YonderAutomationError(status), nullptr, 0); return;
            }
            NSString *sender = YonderEventRead(Mail, item, 'sndr', &status).stringValue;
            if (status != noErr) {
                if (YonderAutomationError(status) == AppleNotFound) continue;
                reply(context, YonderAutomationError(status), nullptr, 0); return;
            }
            if (![subject localizedCaseInsensitiveContainsString:term] && ![sender localizedCaseInsensitiveContainsString:term]) continue;
            if (skip) { --skip; continue; }
            if (rows.count == limit) { more = true; break; }
            NSDictionary *entry = messageFields(item, &status, false);
            if (entry) [rows addObject:entry];
        }
        if (status == errAEEventNotPermitted || status == errAEEventWouldRequireUserConsent) {
            reply(context, ApplePermissionDenied, nullptr, 0); return;
        }
        YonderReplyJSON(context, reply, @{@"kind": @"apple_mail_list", @"messages": rows, @"more": @(more)});
    });
}

extern "C" void yonder_apple_mail_write(const char *, const char *input, void *context,
        YonderAppleWriteAllowed allowed, YonderAppleReply reply) {
    NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
        [NSData dataWithBytes:input length:strlen(input)] options:0 error:nil];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        if (!allowed(context) || yonder_apple_mail_status(false, false) != AppleGranted) {
            reply(context, ApplePermissionDenied, nullptr, 0); return;
        }
        NSAppleEventDescriptor *item = inboxMessage(formUniqueID, [args[@"id"] intValue]);
        OSStatus status = noErr;
        NSDictionary *message = messageFields(item, &status, true);
        if (!message) { reply(context, YonderAutomationError(status), nullptr, 0); return; }
        if (![message[@"version"] isEqual:args[@"expectedHash"]]) { reply(context, AppleConflict, nullptr, 0); return; }
        BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
        BOOL read = [args[@"field"] isEqual:@"read"];
        BOOL enabled = [args[@"value"] boolValue];
        NSString *title = read ? (enabled ? (chinese ? @"标为已读" : @"Mark as read") : (chinese ? @"标为未读" : @"Mark as unread")) :
            (enabled ? (chinese ? @"标记邮件" : @"Flag email") : (chinese ? @"取消邮件标记" : @"Remove email flag"));
        NSString *preview = [NSString stringWithFormat:@"%@\n%@", message[@"sender"], message[@"subject"]];
        if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
        YonderConfirmWrite(title, preview, ^(BOOL confirmed) {
            if (!confirmed || !allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
                OSStatus outcome = noErr;
                NSDictionary *current = messageFields(item, &outcome, true);
                if (![current[@"version"] isEqual:args[@"expectedHash"]]) {
                    reply(context, AppleConflict, nullptr, 0); return;
                }
                if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
                YonderEventSend(Mail, kAECoreSuite, kAESetData, @{
                    @(keyDirectObject): YonderEventProperty(item, read ? 'isrd' : 'isfl'),
                    @(keyAEData): [NSAppleEventDescriptor descriptorWithBoolean:enabled],
                }, &outcome);
                if (outcome != noErr) { reply(context, YonderAutomationError(outcome), nullptr, 0); return; }
                YonderReplyJSON(context, reply, @{@"kind": @"apple_mail_update", @"id": args[@"id"], @"field": args[@"field"], @"value": @(enabled)});
            });
        });
    });
}
