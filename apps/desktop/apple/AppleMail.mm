#import "AppleResourceAttachment.h"
#import "AppleMailDraftText.h"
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
            if (!entry) {
                if (status != noErr && YonderAutomationError(status) == AppleNotFound) continue;
                reply(context, status == noErr ? AppleReadFailed : YonderAutomationError(status), nullptr, 0); return;
            }
            [rows addObject:entry];
        }
        YonderReplyJSON(context, reply, @{@"kind": @"apple_mail_list", @"messages": rows, @"more": @(more)});
    });
}

static NSArray<NSAppleEventDescriptor *> *recentDrafts(OSStatus *status) {
    NSAppleEventDescriptor *mailbox = YonderEventProperty(nil, 'drmb');
    NSInteger count = YonderEventSend(Mail, kAECoreSuite, kAECountElements,
        @{ @(keyDirectObject): mailbox,
           @(keyAEObjectClass): [NSAppleEventDescriptor descriptorWithTypeCode:'mssg'] }, status).int32Value;
    if (*status != noErr) return nil;
    NSMutableArray *items = [NSMutableArray array];
    for (int32_t index = 1; index <= MIN(count, 40); ++index) {
        [items addObject:YonderEventObject('mssg', formAbsolutePosition, [NSAppleEventDescriptor descriptorWithInt32:index], mailbox)];
    }
    return items;
}

static NSDictionary *saveReplyDraft(NSAppleEventDescriptor *item, NSDictionary *args, void *context,
        YonderAppleWriteAllowed allowed, int32_t *error) {
    OSStatus status = noErr;
    *error = AppleReadFailed;
    NSArray *oldDrafts = recentDrafts(&status);
    if (!oldDrafts) { *error = YonderAutomationError(status); return nil; }
    NSMutableSet *before = [NSMutableSet set];
    for (NSAppleEventDescriptor *row in oldDrafts) {
        int32_t draftID = YonderEventRead(Mail, row, 'ID  ', &status).int32Value;
        if (status == noErr && draftID > 0) [before addObject:@(draftID)];
    }
    if (!allowed(context)) { *error = AppleCancelled; return nil; }
    NSAppleEventDescriptor *replyDraft = YonderEventSend(Mail, 'emal', 'rpms', @{
        @(keyDirectObject): item,
        @((AEKeyword)'ropw'): [NSAppleEventDescriptor descriptorWithBoolean:NO],
        @((AEKeyword)'rpal'): [NSAppleEventDescriptor descriptorWithBoolean:NO],
    }, &status);
    if (!replyDraft) { *error = YonderAutomationError(status); return nil; }
    NSString *subject = YonderEventRead(Mail, replyDraft, 'subj', &status).stringValue;
    if (!subject || status != noErr) { *error = YonderAutomationError(status); return nil; }
    NSString *quoted = YonderEventRead(Mail, replyDraft, 'ctnt', &status).stringValue;
    if (status != noErr) { *error = YonderAutomationError(status); return nil; }
    NSString *body = args[@"content"];
    NSString *full = quoted.length ? [NSString stringWithFormat:@"%@\n\n%@", body, quoted] : body;
    if (!allowed(context)) { *error = AppleCancelled; return nil; }
    YonderEventSend(Mail, kAECoreSuite, kAESetData, @{
        @(keyDirectObject): YonderEventProperty(replyDraft, 'ctnt'),
        @(keyAEData): [NSAppleEventDescriptor descriptorWithString:full],
    }, &status);
    if (status != noErr) { *error = YonderAutomationError(status); return nil; }
    if (!allowed(context)) { *error = AppleCancelled; return nil; }
    YonderEventSend(Mail, kAECoreSuite, kAESave, @{ @(keyDirectObject): replyDraft }, &status);
    if (status != noErr) { *error = YonderAutomationError(status); return nil; }
    // Saving can precede visibility in the Drafts mailbox. Read back only and never repeat the save.
    for (int attempt = 0; attempt < 3; ++attempt) {
        if (attempt) [NSThread sleepForTimeInterval:0.25 * attempt];
        NSNumber *matchingDraft = nil;
        NSArray *rows = recentDrafts(&status);
        if (!rows) continue;
        for (NSAppleEventDescriptor *row in rows) {
            int32_t draftID = YonderEventRead(Mail, row, 'ID  ', &status).int32Value;
            if (status != noErr || draftID <= 0 || [before containsObject:@(draftID)]) continue;
            if (![YonderEventRead(Mail, row, 'subj', &status).stringValue isEqualToString:subject]) continue;
            NSString *persisted = YonderEventRead(Mail, row, 'ctnt', &status).stringValue;
            if (status != noErr || !YonderMailDraftContainsReply(persisted, body)) continue;
            if (matchingDraft) { *error = AppleConflict; return nil; }
            matchingDraft = @(draftID);
        }
        if (matchingDraft) return @{@"kind": @"apple_mail_reply_draft", @"id": args[@"id"],
            @"draftId": matchingDraft.stringValue, @"subject": YonderText(subject, 320), @"saved": @YES};
    }
    *error = AppleUnavailable;
    return nil;
}

extern "C" void yonder_apple_mail_write(const char *name, const char *input, void *context,
        YonderAppleWriteAllowed allowed, YonderAppleReply reply) {
    NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
        [NSData dataWithBytes:input length:strlen(input)] options:0 error:nil];
    bool draft = strcmp(name, "apple_mail_reply_draft") == 0;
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
        if (draft) {
            title = chinese ? @"保存邮件回复草稿" : @"Save email reply draft";
            NSString *recipient = YonderEventRead(Mail, item, 'rpto', &status).stringValue;
            if (!recipient.length) recipient = message[@"sender"];
            if (!recipient.length) { reply(context, AppleNotFound, nullptr, 0); return; }
            preview = [NSString stringWithFormat:@"%@\n%@\n\n%@", YonderText(recipient, 320), message[@"subject"], args[@"content"]];
        }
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
                if (draft) {
                    int32_t draftError = AppleReadFailed;
                    NSDictionary *saved = saveReplyDraft(item, args, context, allowed, &draftError);
                    if (saved) YonderReplyJSON(context, reply, saved);
                    else reply(context, draftError, nullptr, 0);
                    return;
                }
                YonderEventSend(Mail, kAECoreSuite, kAESetData, @{
                    @(keyDirectObject): YonderEventProperty(item, read ? 'isrd' : 'isfl'),
                    @(keyAEData): [NSAppleEventDescriptor descriptorWithBoolean:enabled],
                }, &outcome);
                if (outcome != noErr) { reply(context, YonderAutomationError(outcome), nullptr, 0); return; }
                NSAppleEventDescriptor *saved = YonderEventRead(Mail, item, read ? 'isrd' : 'isfl', &outcome);
                if (outcome != noErr) { reply(context, YonderAutomationError(outcome), nullptr, 0); return; }
                if (!saved || saved.booleanValue != enabled) { reply(context, AppleConflict, nullptr, 0); return; }
                YonderReplyJSON(context, reply, @{@"kind": @"apple_mail_update", @"id": args[@"id"], @"field": args[@"field"], @"value": @(saved.booleanValue)});
            });
        });
    });
}

#if defined(YONDER_MAIL_ATTACHMENTS) && YONDER_MAIL_ATTACHMENTS
#import "AppleMailAttachments.h"
#endif
