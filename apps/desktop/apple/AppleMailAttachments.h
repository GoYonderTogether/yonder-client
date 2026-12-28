#pragma once
// Included only by AppleMail.mm. Independent of the legacy boolean list/read entry point.
namespace MailAttachments {
using Allowed = bool (*)(void *);

static bool validText(id value, NSUInteger maxBytes) {
    return [value isKindOfClass:NSString.class] && [value length] &&
        [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= maxBytes &&
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound;
}

static bool validInput(NSDictionary *args, bool list) {
    if (![args isKindOfClass:NSDictionary.class]) return false;
    NSString *identifier = args[@"id"], *version = args[@"expectedHash"];
    if (!validText(identifier, 10) || identifier.intValue <= 0 ||
        ![identifier isEqual:@(identifier.intValue).stringValue] || !validText(version, 64) ||
        version.length != 64 || [version rangeOfCharacterFromSet:
            [NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"].invertedSet].location != NSNotFound)
        return false;
    if (!list) {
        NSString *ref = args[@"attachmentId"];
        return args.count == 3 && validText(ref, 2048) && ref.length > 65 && [ref characterAtIndex:64] == ':' &&
            [[ref substringToIndex:64] rangeOfCharacterFromSet:
                [NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"].invertedSet].location == NSNotFound;
    }
    NSNumber *offset = args[@"offset"];
    if (!offset) return args.count == 2;
    return args.count == 3 && [offset isKindOfClass:NSNumber.class] &&
        CFGetTypeID((__bridge CFTypeRef)offset) != CFBooleanGetTypeID() &&
        offset.intValue >= 0 && offset.intValue <= 5000 && [offset isEqualToNumber:@(offset.intValue)];
}

static int32_t verifyMessage(NSAppleEventDescriptor *item, NSDictionary *args) {
    OSStatus status = noErr;
    NSDictionary *message = messageFields(item, &status, true);
    if (!message) return YonderAutomationError(status);
    return [message[@"id"] isEqual:args[@"id"]] && [message[@"version"] isEqual:args[@"expectedHash"]]
        ? AppleOK : AppleConflict;
}

// The same attachment identifier may occur under a different message. Keep the native ID for
// formUniqueID, but bind the public reference to its parent, version and attachment metadata.
static NSDictionary *metadata(NSAppleEventDescriptor *attachment, NSDictionary *args, int32_t *error) {
    OSStatus status = noErr;
    *error = AppleReadFailed;
    auto field = [&](DescType key) -> NSAppleEventDescriptor * {
        if (status != noErr) return nil;
        NSAppleEventDescriptor *value = YonderEventRead(Mail, attachment, key, &status);
        if (!value && status == noErr) status = errAEEventFailed;
        return value;
    };
    NSString *identifier = field('ID  ').stringValue;
    NSString *name = field(pName).stringValue.lastPathComponent;
    NSString *mime = field('attp').stringValue;
    int32_t estimate = field('atsz').int32Value;
    BOOL downloaded = field('atdn').booleanValue;
    if (status != noErr) { *error = YonderAutomationError(status); return nil; }
    if (!validText(identifier, 1983) || !validText(name, 255) || [name isEqual:@"."] ||
        [name isEqual:@".."] || [name containsString:@"\\"] || [name containsString:@"/"] || estimate < 0)
        return nil;
    if (!validText(mime, 128)) mime = YonderAttachmentMIME(name);
    NSData *identity = [NSJSONSerialization dataWithJSONObject:
        @[args[@"id"], args[@"expectedHash"], identifier, name, mime, @(estimate)] options:0 error:nil];
    if (!identity) return nil;
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(identity.bytes, (CC_LONG)identity.length, hash);
    NSString *ref = [NSString stringWithFormat:@"%@:%@", YonderHashHex(hash), identifier];
    return @{@"id": ref, @"name": name, @"mimeType": mime, @"size": @(estimate), @"downloaded": @(downloaded)};
}

static int32_t checkAccess(void *context, Allowed allowed) {
    if (!allowed || !allowed(context)) return AppleCancelled;
    return yonder_apple_mail_status(false, false) == AppleGranted ? AppleOK : ApplePermissionDenied;
}

static void enumerate(NSAppleEventDescriptor *item, NSDictionary *args, void *context, Allowed allowed,
                      YonderAppleReply reply) {
    OSStatus status = noErr;
    NSAppleEventDescriptor *count = YonderEventSend(Mail, kAECoreSuite, kAECountElements,
        @{@(keyDirectObject): item, @(keyAEObjectClass): [NSAppleEventDescriptor descriptorWithTypeCode:'attc']}, &status);
    if (!count || status != noErr || count.int32Value < 0) {
        reply(context, YonderAutomationError(status), nullptr, 0); return;
    }
    int32_t offset = [args[@"offset"] intValue], end = MIN(offset + 20, count.int32Value);
    NSMutableArray *rows = [NSMutableArray array];
    NSMutableSet *seen = [NSMutableSet set];
    for (int32_t i = offset + 1; i <= end; ++i) {
        if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
        NSAppleEventDescriptor *attachment = YonderEventObject('attc', formAbsolutePosition,
            [NSAppleEventDescriptor descriptorWithInt32:i], item);
        int32_t error;
        NSDictionary *row = metadata(attachment, args, &error);
        if (!row) { reply(context, error, nullptr, 0); return; }
        NSString *identifier = [row[@"id"] substringFromIndex:65];
        if ([seen containsObject:identifier]) { reply(context, AppleConflict, nullptr, 0); return; }
        [seen addObject:identifier];
        [rows addObject:row];
    }
    int32_t error = verifyMessage(item, args);
    if (error == AppleOK) error = checkAccess(context, allowed);
    if (error != AppleOK) { reply(context, error, nullptr, 0); return; }
    YonderReplyJSON(context, reply, @{@"kind": @"apple_mail_attachments_list", @"id": args[@"id"],
        @"version": args[@"expectedHash"], @"attachments": rows, @"more": @(end < count.int32Value)});
}

static int32_t fetch(NSAppleEventDescriptor *item, NSDictionary *args, void *context, Allowed allowed,
                     NSDictionary **info, NSData **contents) {
    NSString *ref = args[@"attachmentId"];
    NSAppleEventDescriptor *attachment = YonderEventObject('attc', formUniqueID,
        [NSAppleEventDescriptor descriptorWithString:[ref substringFromIndex:65]], item);
    int32_t error;
    NSDictionary *before = metadata(attachment, args, &error);
    if (!before) return error;
    if (![before[@"id"] isEqual:ref]) return AppleConflict;
    if (![before[@"downloaded"] boolValue]) return AppleUnavailable;
    if ([before[@"size"] unsignedIntegerValue] > YonderAttachmentLimit) return AppleTooLarge;
    YonderTemporaryAttachmentDirectory temporary;
    if (!temporary.url) return AppleReadFailed;
    NSURL *destination = [temporary.url URLByAppendingPathComponent:@"contents" isDirectory:NO];
    if (!allowed(context)) return AppleCancelled;
    OSStatus status = noErr;
    YonderEventSend(Mail, kAECoreSuite, kAESave, @{@(keyDirectObject): attachment,
        @(keyAEFile): [NSAppleEventDescriptor descriptorWithFileURL:destination]}, &status);
    if (status != noErr) return YonderAutomationError(status);
    error = checkAccess(context, allowed);
    if (error != AppleOK) return error;
    error = verifyMessage(item, args);
    if (error != AppleOK) return error;
    NSDictionary *after = metadata(attachment, args, &error);
    if (!after) return error;
    if (![after isEqual:before]) return AppleConflict;
    int fd = open(temporary.url.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    if (fd == -1) return AppleReadFailed;
    NSData *data = YonderReadAttachment(fd, @"contents", &error);
    close(fd);
    if (!data) return error;
    // Automation consent may have changed while rechecking metadata or copying the file.
    error = checkAccess(context, allowed);
    if (error != AppleOK) return error;
    *contents = data;
    *info = after;
    return AppleOK;
}
} // namespace MailAttachments

// One confirmation per command. Never prompt for OS permission or launch Mail here.
extern "C" void yonder_apple_mail_attachments(const char *name, const char *input, void *context,
        MailAttachments::Allowed allowed, YonderAppleReply reply) {
    @autoreleasepool {
        bool list = name && strcmp(name, "apple_mail_attachments_list") == 0;
        if (!input || !name || (!list && strcmp(name, "apple_mail_attachment_read") != 0)) {
            reply(context, AppleInvalidInput, nullptr, 0); return;
        }
        NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
            [NSData dataWithBytes:input length:strlen(input)] options:0 error:nil];
        if (!MailAttachments::validInput(args, list)) { reply(context, AppleInvalidInput, nullptr, 0); return; }
        if (!allowed || !allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
        BOOL zh = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
        NSString *title = list ? (zh ? @"列出邮件附件" : @"List mail attachments") :
            (zh ? @"读取并上传邮件附件" : @"Read and upload mail attachment");
        NSString *preview = list ?
            [NSString stringWithFormat:zh ? @"收件箱邮件 #%@，从第 %d 项开始。将附件名称和大小提供给当前任务。" :
                @"Inbox message #%@, starting at item %d. Share attachment names and sizes with this task.",
                args[@"id"], [args[@"offset"] intValue] + 1] :
            [NSString stringWithFormat:zh ? @"收件箱邮件 #%@，附件编号 %@。将这一份原件上传给当前任务。" :
                @"Inbox message #%@, attachment %@. Upload this original file for this task.",
                args[@"id"], [args[@"attachmentId"] substringToIndex:12]];
        YonderConfirmWrite(title, preview, ^(BOOL confirmed) {
            if (!confirmed || !allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
                int32_t status = MailAttachments::checkAccess(context, allowed);
                if (status != AppleOK) { reply(context, status, nullptr, 0); return; }
                NSAppleEventDescriptor *item = inboxMessage(formUniqueID, [args[@"id"] intValue]);
                status = MailAttachments::verifyMessage(item, args);
                if (status != AppleOK) { reply(context, status, nullptr, 0); return; }
                if (list) { MailAttachments::enumerate(item, args, context, allowed, reply); return; }
                NSDictionary *info = nil;
                NSData *contents = nil;
                status = MailAttachments::fetch(item, args, context, allowed, &info, &contents);
                if (status != AppleOK) { reply(context, status, nullptr, 0); return; }
                YonderReplyAttachment(context, reply, info[@"name"], info[@"mimeType"], contents);
            });
        });
    }
}
