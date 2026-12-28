#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#include <cmath>

typedef void (*QQReply)(void *, const char *);
static char kQQField;

// Keep the native field editor and its masked text clear of the trailing paste button.
@interface YonderQQCell : NSSecureTextFieldCell
@end
@implementation YonderQQCell
- (NSRect)drawingRectForBounds:(NSRect)bounds {
    NSRect rect = [super drawingRectForBounds:bounds];
    rect.size.width = MAX(0, NSWidth(rect) - 36);
    return rect;
}
@end

@interface YonderQQEntry : NSObject
@property(nonatomic, strong) NSSecureTextField *field;
@property(nonatomic, strong) NSButton *pasteButton;
@property(nonatomic, strong) id keyMonitor;
@property(nonatomic, strong) NSTask *verification;
@property(nonatomic) BOOL cancelled;
@end
@implementation YonderQQEntry
- (void)pasteCode:(id)sender {
    if (self.cancelled || self.field.hidden || self.verification.running) return;
    [self.field selectText:sender];
    NSText *editor = self.field.currentEditor;
    if (editor) [NSApp sendAction:@selector(paste:) to:editor from:sender];
}
- (void)dealloc {
    if (_keyMonitor) [NSEvent removeMonitor:_keyMonitor];
}
@end

extern "C" void yonder_qq_field_place(void *reference, double x, double y, double w, double h) {
    WKWebView *view = (__bridge WKWebView *)reference;
    if (!view.window || !std::isfinite(x) || !std::isfinite(y) || !std::isfinite(w) || !std::isfinite(h)) return;
    NSRect rect = NSMakeRect(x, view.isFlipped ? y : NSHeight(view.bounds) - y - h, w, h);
    YonderQQEntry *entry = objc_getAssociatedObject(view, &kQQField);
    if (NSWidth(rect) < 60 || NSHeight(rect) < 20 || !NSContainsRect(view.bounds, rect)) {
        entry.field.hidden = YES;
        entry.pasteButton.hidden = YES;
        return;
    }
    if (!entry) {
        entry = [YonderQQEntry new];
        entry.field = [[NSSecureTextField alloc] initWithFrame:rect];
        entry.field.cell = [[YonderQQCell alloc] initTextCell:@""];
        entry.field.bordered = YES;
        entry.field.bezeled = YES;
        entry.field.editable = YES;
        entry.field.selectable = YES;
        entry.field.cell.scrollable = YES;
        entry.field.placeholderString = @"粘贴 QQ 邮箱授权码";
        entry.field.accessibilityLabel = @"QQ 邮箱授权码";
        entry.field.focusRingType = NSFocusRingTypeExterior;
        entry.field.font = [NSFont systemFontOfSize:14];
        __weak NSSecureTextField *weakField = entry.field;
        entry.keyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown handler:^NSEvent *(NSEvent *event) {
            NSSecureTextField *field = weakField;
            const NSEventModifierFlags wanted = NSEventModifierFlagCommand;
            const NSEventModifierFlags relevant = wanted | NSEventModifierFlagOption | NSEventModifierFlagControl | NSEventModifierFlagShift;
            NSText *editor = field.currentEditor;
            if (field.hidden || !editor || event.window != field.window ||
                (event.modifierFlags & relevant) != wanted ||
                ![event.charactersIgnoringModifiers.lowercaseString isEqualToString:@"v"]) return event;
            // AppKit performs the paste. Neither the WebView nor this bridge reads the pasteboard.
            [NSApp sendAction:@selector(paste:) to:editor from:field];
            return nil;
        }];
        objc_setAssociatedObject(view, &kQQField, entry, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [view addSubview:entry.field positioned:NSWindowAbove relativeTo:nil];
        NSImage *icon = [NSImage imageWithSystemSymbolName:@"doc.on.clipboard" accessibilityDescription:@"粘贴授权码"];
        entry.pasteButton = [NSButton buttonWithImage:icon target:entry action:@selector(pasteCode:)];
        entry.pasteButton.bordered = NO;
        entry.pasteButton.toolTip = @"粘贴授权码";
        entry.pasteButton.accessibilityLabel = @"粘贴授权码";
        [view addSubview:entry.pasteButton positioned:NSWindowAbove relativeTo:entry.field];
    }
    entry.field.frame = rect;
    entry.field.hidden = NO;
    entry.pasteButton.frame = NSMakeRect(NSMaxX(rect) - 37, NSMinY(rect) + 2, 34, NSHeight(rect) - 4);
    entry.pasteButton.hidden = NO;
}

extern "C" void yonder_qq_field_clear(void *reference) {
    WKWebView *view = (__bridge WKWebView *)reference;
    YonderQQEntry *entry = objc_getAssociatedObject(view, &kQQField);
    if (!entry) return;
    @synchronized(entry) {
        entry.cancelled = YES;
        if (entry.verification.running) [entry.verification terminate];
    }
    [view.window endEditingFor:entry.field];
    entry.field.stringValue = @"";
    [entry.pasteButton removeFromSuperview];
    [entry.field removeFromSuperview];
    objc_setAssociatedObject(view, &kQQField, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

extern "C" void yonder_qq_verify(void *reference, const char *address, const char *search,
                                  const char *adapterPath, void *context, QQReply reply) {
    WKWebView *view = (__bridge WKWebView *)reference;
    YonderQQEntry *entry = objc_getAssociatedObject(view, &kQQField);
    if (!entry || entry.field.hidden) {
        reply(context, "{\"status\":\"missing_code\"}");
        return;
    }
    [view.window endEditingFor:entry.field];
    NSString *secret = entry.field.stringValue;
    if (entry) entry.field.stringValue = @"";
    if (!secret.length || [secret lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 128) {
        reply(context, "{\"status\":\"missing_code\"}");
        return;
    }
    NSString *path = [NSString stringWithUTF8String:adapterPath];
    NSDictionary *request = @{@"address": [NSString stringWithUTF8String:address],
                               @"code": secret, @"query": [NSString stringWithUTF8String:search]};
    NSData *requestBytes = [NSJSONSerialization dataWithJSONObject:request options:0 error:nil];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        NSTask *process = [NSTask new];
        process.executableURL = [NSURL fileURLWithPath:@"/usr/bin/python3"];
        process.arguments = @[@"-E", @"-s", @"-B", path];
        NSPipe *send = [NSPipe pipe], *receive = [NSPipe pipe];
        process.standardInput = send;
        process.standardOutput = receive;
        process.standardError = NSFileHandle.fileHandleWithNullDevice;
        @synchronized(entry) {
            if (entry.cancelled || ![process launchAndReturnError:nil]) {
                reply(context, "{\"status\":\"not_verified\"}");
                return;
            }
            entry.verification = process;
        }
        [send.fileHandleForWriting writeData:requestBytes error:nil];
        [send.fileHandleForWriting writeData:[@"\n" dataUsingEncoding:NSUTF8StringEncoding] error:nil];
        [send.fileHandleForWriting closeFile];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 22 * NSEC_PER_SEC),
                       dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
            if (process.running) [process terminate];
        });
        NSData *output = [receive.fileHandleForReading readDataToEndOfFile];
        NSDictionary *result = [NSJSONSerialization JSONObjectWithData:output options:0 error:nil];
        NSSet *statuses = [NSSet setWithArray:@[@"verified", @"rejected", @"unreachable", @"not_verified"]];
        NSString *status = [result isKindOfClass:NSDictionary.class] ? result[@"status"] : nil;
        if (![statuses containsObject:status ?: @""]) status = @"not_verified";
        NSMutableDictionary *report = [@{@"status":status} mutableCopy];
        for (NSString *key in @[@"recent", @"matches"]) {
            if ([result isKindOfClass:NSDictionary.class] && [result[key] isKindOfClass:NSNumber.class])
                report[key] = @([result[key] unsignedIntegerValue]);
        }
        NSData *safe = [NSJSONSerialization dataWithJSONObject:report options:0 error:nil];
        NSString *json = [[NSString alloc] initWithData:safe encoding:NSUTF8StringEncoding];
        reply(context, json.UTF8String);
    });
}
