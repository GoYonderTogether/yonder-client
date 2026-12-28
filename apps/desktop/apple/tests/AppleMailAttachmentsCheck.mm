// All Automation calls are substituted. Only synthetic data is written to a temporary directory.
#import "../MacConnectorEvents.h"
#include <cassert>
#include <unistd.h>
using AE = NSAppleEventDescriptor;
enum Mode { Normal, Decline, NotLocal, Cancelled, Revoked, RevokedAfterMetadata, Swapped, ChangedMessage, Oversize, FailedSave, Duplicate };
static Mode mode;
static bool saved, finalMetadata;
static NSURL *parent;
static int reads;
static AE *fakeObject(DescType kind, DescType form, AE *key, AE *container) {
    if (kind == 'mssg') return [AE descriptorWithString:[NSString stringWithFormat:@"m-%d", key.int32Value]];
    assert(kind == 'attc' && [container.stringValue isEqual:@"m-42"]);
    if (form == formUniqueID) return key;
    assert(form == formAbsolutePosition);
    return [AE descriptorWithString:[NSString stringWithFormat:@"part-%d", mode == Duplicate ? 1 : key.int32Value]];
}
static AE *fakeRead(NSString *, AE *item, DescType field, OSStatus *status) {
    ++reads;
    *status = noErr;
    NSString *key = item.stringValue;
    if ([key hasPrefix:@"m-"]) {
        switch (field) {
            case 'ID  ': return [AE descriptorWithInt32:saved && mode == ChangedMessage ? 99 : 42];
            case 'subj': return [AE descriptorWithString:@"fixture"];
            case 'sndr': return [AE descriptorWithString:@"test@example.invalid"];
            case 'rdrc': return [AE descriptorWithDate:[NSDate dateWithTimeIntervalSince1970:1000]];
            case 'isrd': case 'isfl': return [AE descriptorWithBoolean:NO];
            default: abort();
        }
    }
    switch (field) {
        case 'ID  ': return [AE descriptorWithString:saved && mode == Swapped ? @"part-99" : key];
        case pName: return [AE descriptorWithString:@"../sample.bin"];
        case 'attp': return [AE descriptorWithString:@"application/octet-stream"];
        case 'atsz': return [AE descriptorWithInt32:6];
        case 'atdn':
            finalMetadata = saved;
            return [AE descriptorWithBoolean:mode != NotLocal];
        default: abort();
    }
}
static AE *fakeSend(NSString *, AEEventClass suite, AEEventID action, NSDictionary *params, OSStatus *status) {
    assert(suite == kAECoreSuite);
    *status = noErr;
    if (action == kAECountElements) return [AE descriptorWithInt32:21];
    assert(action == kAESave && !saved);
    NSString *part = [params[@(keyDirectObject)] stringValue];
    assert([part isEqual:@"part-1"] || [part isEqual:@"part-21"]);
    NSURL *file = [params[@(keyAEFile)] fileURLValue];
    assert([file.lastPathComponent isEqual:@"contents"]);
    parent = file.URLByDeletingLastPathComponent;
    const char *bytes = [part isEqual:@"part-21"] ? "z\0y" : "a\0b";
    assert([[NSData dataWithBytes:bytes length:3] writeToURL:file atomically:NO]);
    saved = true;
    if (mode == Oversize) assert(truncate(file.fileSystemRepresentation, 20 * 1024 * 1024 + 1) == 0);
    if (mode == FailedSave) *status = errAEEventFailed;
    return nil;
}
static int32_t fakeAuth(NSString *, bool prompt, bool start) {
    assert(!prompt && !start);
    return (saved && mode == Revoked) || (finalMetadata && mode == RevokedAfterMetadata) ? AppleDenied : AppleGranted;
}
#define YonderEventObject fakeObject
#define YonderEventRead fakeRead
#define YonderEventSend fakeSend
#define YonderAutomationStatus fakeAuth
#define YONDER_APPLE_ACTION_FIXTURE 1
#define YONDER_MAIL_ATTACHMENTS 1
static dispatch_semaphore_t finished;
static int prompts;
static bool uploading;
void YonderConfirmWrite(NSString *title, NSString *preview, void (^complete)(BOOL)) {
    assert(title.length && preview.length);
    assert(([preview containsString:@"上传"] || [preview containsString:@"Upload"]) == uploading);
    ++prompts;
    complete(mode != Decline);
}
#import "../AppleMail.mm"
#undef YonderAutomationStatus
#undef YonderEventSend
#undef YonderEventRead
#undef YonderEventObject

static bool allowed(void *) { return !(saved && mode == Cancelled); }
static NSData *out;
static int32_t code;
static void receive(void *, int32_t status, const void *bytes, size_t length) {
    assert(code == -1);
    assert(!parent || ![NSFileManager.defaultManager fileExistsAtPath:parent.path]);
    code = status;
    out = bytes ? [NSData dataWithBytes:bytes length:length] : nil;
    assert((code == AppleOK) == (out != nil));
    dispatch_semaphore_signal(finished);
}
static const char *listName = "apple_mail_attachments_list";
static const char *readName = "apple_mail_attachment_read";
static void run(const char *name, NSDictionary *args, Mode test, int32_t expected, bool grant = true) {
    finished = dispatch_semaphore_create(0);
    prompts = 0;
    uploading = strcmp(name, readName) == 0;
    code = -1;
    mode = test;
    saved = false;
    finalMetadata = false;
    parent = nil;
    NSData *input = [NSJSONSerialization dataWithJSONObject:args options:0 error:nil];
    NSString *json = [[NSString alloc] initWithData:input encoding:NSUTF8StringEncoding];
    yonder_apple_mail_attachments(name, json.UTF8String, nullptr, grant ? allowed : nullptr, receive);
    assert(dispatch_semaphore_wait(finished, dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC)) == 0);
    assert(prompts == (grant && expected != AppleInvalidInput ? 1 : 0));
    assert(code == expected);
}
int main() {
    @autoreleasepool {
        OSStatus status = noErr;
        NSString *version = messageFields(inboxMessage(formUniqueID, 42), &status, true)[@"version"];
        NSDictionary *list = @{@"id": @"42", @"expectedHash": version};
        reads = 0;
        run(listName, list, Normal, AppleCancelled, false);
        run("apple_mail_read", list, Normal, AppleInvalidInput);
        run(listName, @{@"id":@"42",@"expectedHash":version,@"offset":@YES}, Normal, AppleInvalidInput);
        run(listName, list, Decline, AppleCancelled);
        assert(!reads);
        run(listName, list, Normal, AppleOK);
        NSDictionary *page = [NSJSONSerialization JSONObjectWithData:out options:0 error:nil];
        assert([page[@"attachments"] count] == 20 && [page[@"more"] boolValue]);
        NSDictionary *row = page[@"attachments"][0];
        assert([row[@"name"] isEqual:@"sample.bin"] && [row[@"downloaded"] boolValue]);
        run(listName, @{@"id":@"42",@"expectedHash":version,@"offset":@20}, Normal, AppleOK);
        page = [NSJSONSerialization JSONObjectWithData:out options:0 error:nil];
        assert([page[@"attachments"] count] == 1 && ![page[@"more"] boolValue]);
        // Same name and estimated size on both pages. The selected reference controls the bytes.
        NSDictionary *last = page[@"attachments"][0];
        assert([last[@"name"] isEqual:row[@"name"]] && ![last[@"id"] isEqual:row[@"id"]]);
        run(readName, @{@"id":@"42",@"expectedHash":version,@"attachmentId":last[@"id"]}, Normal, AppleOK);
        uint32_t header;
        [out getBytes:&header length:sizeof(header)];
        NSUInteger payload = 4 + CFSwapInt32BigToHost(header);
        assert(out.length == payload + 3 && !memcmp((const char *)out.bytes + payload, "z\0y", 3));
        run(listName, list, Duplicate, AppleConflict);
        NSDictionary *input = @{@"id":@"42",@"expectedHash":version,@"attachmentId":row[@"id"]};
        reads = 0;
        run(readName, input, Decline, AppleCancelled);
        assert(!reads && !saved);
        run(readName, input, Normal, AppleOK);
        uint32_t size;
        [out getBytes:&size length:sizeof(size)];
        NSUInteger offset = 4 + CFSwapInt32BigToHost(size);
        assert(out.length == offset + 3 && !memcmp((const char *)out.bytes + offset, "a\0b", 3));
        run(readName, input, NotLocal, AppleUnavailable);
        assert(!saved);
        run(readName, @{@"id":@"41",@"expectedHash":version,@"attachmentId":row[@"id"]}, Normal, AppleConflict);
        assert(!saved);
        run(readName, @{@"id":@"42",@"expectedHash":[@"0" stringByPaddingToLength:64 withString:@"0" startingAtIndex:0],
                        @"attachmentId":row[@"id"]}, Normal, AppleConflict);
        assert(!saved);
        run(readName, @{@"id":@"42",@"expectedHash":version,@"attachmentId":[row[@"id"] stringByAppendingString:@"x"]},
            Normal, AppleConflict);
        assert(!saved);
        run(readName, input, Cancelled, AppleCancelled);
        run(readName, input, Revoked, ApplePermissionDenied);
        run(readName, input, RevokedAfterMetadata, ApplePermissionDenied);
        run(readName, input, Swapped, AppleConflict);
        run(readName, input, ChangedMessage, AppleConflict);
        run(readName, input, Oversize, AppleTooLarge);
        run(readName, input, FailedSave, AppleReadFailed);
    }
}
