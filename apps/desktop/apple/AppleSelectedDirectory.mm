#import "AppleSelectedDirectory.h"
#import "AppleResourceAttachment.h"
#import <UIKit/UIKit.h>
#import <objc/runtime.h>

using namespace YonderSelectedDirectory;
using DirectoryAllowed = bool (*)(void *);

static int32_t resultCode(Status status) {
    switch (status) {
        case Status::ok: return AppleOK;
        case Status::denied:
        case Status::stale: return ApplePermissionDenied;
        case Status::cancelled: return AppleCancelled;
        case Status::changed: return AppleConflict;
        case Status::tooLarge: return AppleTooLarge;
        case Status::invalid: return AppleNotFound;
        case Status::unavailable: return AppleUnavailable;
    }
}

@interface YonderDirectoryPicker : NSObject <UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate>
@property(nonatomic, copy) void (^complete)(NSURL *);
@end

@implementation YonderDirectoryPicker
- (void)finish:(NSURL *)url {
    void (^complete)(NSURL *) = self.complete;
    self.complete = nil;
    if (complete) complete(url);
}
- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
    [self finish:urls.count == 1 ? urls.firstObject : nil];
}
- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller { [self finish:nil]; }
- (void)presentationControllerDidDismiss:(UIPresentationController *)controller { [self finish:nil]; }
@end

extern "C" void yonder_ios_directory_pick(void *ctx, DirectoryAllowed allowed, YonderAppleReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
        UIViewController *host = nil;
        for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
            if (scene.activationState != UISceneActivationStateForegroundActive ||
                ![scene isKindOfClass:UIWindowScene.class]) continue;
            for (UIWindow *window in ((UIWindowScene *)scene).windows)
                if (window.isKeyWindow) host = window.rootViewController;
        }
        if (!host.viewIfLoaded.window || host.presentedViewController || !allowed(ctx)) {
            reply(ctx, AppleCancelled, nullptr, 0);
            return;
        }
        UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc]
            initForOpeningContentTypes:@[UTTypeFolder] asCopy:NO];
        YonderDirectoryPicker *delegate = [YonderDirectoryPicker new];
        delegate.complete = ^(NSURL *url) {
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
                if (!url) { reply(ctx, AppleCancelled, nullptr, 0); return; }
                Result result = bookmark(url, ^{ return allowed(ctx) ? Status::ok : Status::cancelled; });
                reply(ctx, resultCode(result.status), result.bytes.bytes, result.bytes.length);
            });
        };
        picker.delegate = delegate;
        picker.presentationController.delegate = delegate;
        static char key;
        objc_setAssociatedObject(picker, &key, delegate, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [host presentViewController:picker animated:YES completion:nil];
    });
}

extern "C" void yonder_ios_directory_execute(bool read, const char *payload, const void *bytes, size_t length,
                                             void *ctx, DirectoryAllowed allowed, YonderAppleReply reply) {
    NSData *selection = [NSData dataWithBytes:bytes length:length];
    NSData *input = [NSData dataWithBytes:payload length:strlen(payload)];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSDictionary *args = [NSJSONSerialization JSONObjectWithData:input options:0 error:nil];
        NSString *path = args[@"path"];
        Check check = ^{ return allowed(ctx) ? Status::ok : Status::cancelled; };
        Result result = read ? readFile(selection, path, YonderAttachmentLimit, check)
                             : list(selection, path, args[@"query"], check);
        if (result.status != Status::ok) { reply(ctx, resultCode(result.status), nullptr, 0); return; }
        if (read) {
            if (!result.bytes.length) { reply(ctx, AppleUnsupportedFormat, nullptr, 0); return; }
            YonderReplyAttachment(ctx, reply, path.lastPathComponent, YonderAttachmentMIME(path), result.bytes);
            return;
        }
        NSUInteger total = result.entries.count;
        NSUInteger start = MIN([args[@"offset"] unsignedIntegerValue], total);
        NSUInteger count = MIN(YonderListLimit(args), total - start);
        // Keep the existing JSON envelope even when every row repeats a long relative path.
        for (;;) {
            NSUInteger next = start + count;
            NSDictionary *page = @{@"kind": @"apple_files_list",
                @"entries": [result.entries subarrayWithRange:NSMakeRange(start, count)],
                @"more": @(next < total), @"nextOffset": next < total ? @(next) : (id)NSNull.null};
            NSData *json = [NSJSONSerialization dataWithJSONObject:page options:0 error:nil];
            if (json.length <= 180000 || count <= 1) {
                reply(ctx, json ? AppleOK : AppleReadFailed, json.bytes, json.length);
                return;
            }
            count /= 2;
        }
    });
}

// Only one folder may be selected on this installation. The record includes
// a native scope digest; neither the URL nor the bookmark crosses into JS.
static NSURL *directoryRecord(bool create) {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSURL *base = [fm URLForDirectory:NSApplicationSupportDirectory inDomain:NSUserDomainMask
                    appropriateForURL:nil create:create error:nil];
    NSURL *folder = [base URLByAppendingPathComponent:@"SelectedDirectory" isDirectory:YES];
    if (create && (![fm createDirectoryAtURL:folder withIntermediateDirectories:YES
                    attributes:@{NSFileProtectionKey:NSFileProtectionComplete} error:nil] ||
                   ![folder setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil])) return nil;
    return [folder URLByAppendingPathComponent:@"selection"];
}

extern "C" bool yonder_ios_directory_save(const uint8_t *bytes, size_t length) {
    @autoreleasepool {
        NSURL *file = directoryRecord(true);
        return file && [[NSData dataWithBytesNoCopy:(void *)bytes length:length freeWhenDone:NO]
            writeToURL:file options:NSDataWritingAtomic | NSDataWritingFileProtectionComplete error:nil];
    }
}

extern "C" void yonder_ios_directory_forget() {
    @autoreleasepool {
        NSURL *file = directoryRecord(false);
        if (file) [NSFileManager.defaultManager removeItemAtURL:file error:nil];
    }
}

extern "C" void yonder_ios_directory_load(void *ctx, YonderAppleReply reply) {
    @autoreleasepool {
        NSURL *file = directoryRecord(false);
        NSError *error = nil;
        NSData *bytes = file ? [NSData dataWithContentsOfURL:file options:0 error:&error] : nil;
        int32_t status = bytes ? AppleOK :
            (error.code == NSFileReadNoSuchFileError ? AppleNotFound : AppleUnavailable);
        reply(ctx, status, bytes.bytes, bytes.length);
    }
}

extern "C" int32_t yonder_ios_directory_probe(const uint8_t *bytes, size_t length) {
    @autoreleasepool {
        NSData *record = [NSData dataWithBytesNoCopy:(void *)bytes length:length freeWhenDone:NO];
        return resultCode(detail::probe(record));
    }
}
