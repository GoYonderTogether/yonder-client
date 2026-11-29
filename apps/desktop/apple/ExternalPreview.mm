#import <WebKit/WebKit.h>
#import <objc/runtime.h>

using CheckNavigation = bool (*)(void *, const char *, bool);
using ReportFailure = void (*)(void *, const char *);
using FreeContext = void (*)(void *);

@interface YonderPreviewNavigation : NSObject <WKNavigationDelegate>
@property(nonatomic, strong) id<WKNavigationDelegate> original;
@property(nonatomic) void *context;
@property(nonatomic) CheckNavigation checkNavigation;
@property(nonatomic) ReportFailure reportFailure;
@property(nonatomic) FreeContext freeContext;
@end

@implementation YonderPreviewNavigation
- (BOOL)respondsToSelector:(SEL)selector {
    return [super respondsToSelector:selector] || [self.original respondsToSelector:selector];
}

- (id)forwardingTargetForSelector:(SEL)selector {
    return [self.original respondsToSelector:selector] ? self.original : [super forwardingTargetForSelector:selector];
}

- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
        decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    // A nil target belongs to WKUIDelegate's popup path.
    bool download = false;
    if (@available(macOS 11.3, *)) download = action.shouldPerformDownload;
    if (self.checkNavigation && action.targetFrame && !download &&
        !self.checkNavigation(self.context, action.request.URL.absoluteString.UTF8String, action.targetFrame.mainFrame)) {
        decide(WKNavigationActionPolicyCancel);
        return;
    }
    if ([self.original respondsToSelector:_cmd]) {
        [self.original webView:view decidePolicyForNavigationAction:action decisionHandler:decide];
    } else {
        decide(WKNavigationActionPolicyAllow);
    }
}

- (void)reportNavigationFailure:(NSError *)error {
    if (!self.reportFailure || ([error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled)) return;
    NSURL *url = error.userInfo[NSURLErrorFailingURLErrorKey];
    self.reportFailure(self.context, url.absoluteString.UTF8String);
}

- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self reportNavigationFailure:error];
    if ([self.original respondsToSelector:_cmd]) [self.original webView:view didFailProvisionalNavigation:navigation withError:error];
}

- (void)webView:(WKWebView *)view didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    [self reportNavigationFailure:error];
    if ([self.original respondsToSelector:_cmd]) [self.original webView:view didFailNavigation:navigation withError:error];
}

- (void)dealloc {
    if (self.freeContext) self.freeContext(self.context);
}
@end

namespace {
char navigationKey;
}

extern "C" void yonder_set_preview_navigation(void *pointer, void *context, CheckNavigation check,
    ReportFailure failure, FreeContext freeContext) {
    WKWebView *view = (__bridge WKWebView *)pointer;
    auto *delegate = [[YonderPreviewNavigation alloc] init];
    delegate.original = view.navigationDelegate;
    delegate.context = context;
    delegate.checkNavigation = check;
    delegate.reportFailure = failure;
    delegate.freeContext = freeContext;
    objc_setAssociatedObject(view, &navigationKey, delegate, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    view.navigationDelegate = delegate;
}

extern "C" void yonder_remove_preview_navigation(void *pointer) {
    WKWebView *view = (__bridge WKWebView *)pointer;
    YonderPreviewNavigation *delegate = objc_getAssociatedObject(view, &navigationKey);
    if (!delegate) return;
    view.navigationDelegate = delegate.original;
    objc_setAssociatedObject(view, &navigationKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

@interface YonderBrowserReadOnlyView : NSView
@end

@implementation YonderBrowserReadOnlyView
- (void)mouseDown:(NSEvent *)event { (void)event; }
- (void)rightMouseDown:(NSEvent *)event { (void)event; }
- (void)otherMouseDown:(NSEvent *)event { (void)event; }
- (void)scrollWheel:(NSEvent *)event { (void)event; }
@end

namespace {
char readOnlyKey;
}

extern "C" void yonder_task_browser_interactive(void *pointer, bool enabled) {
    WKWebView *view = (__bridge WKWebView *)pointer;
    NSView *blocker = objc_getAssociatedObject(view, &readOnlyKey);
    if (enabled) {
        [blocker removeFromSuperview];
        objc_setAssociatedObject(view, &readOnlyKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    } else if (!blocker) {
        blocker = [[YonderBrowserReadOnlyView alloc] initWithFrame:view.bounds];
        blocker.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
        [view addSubview:blocker positioned:NSWindowAbove relativeTo:nil];
        objc_setAssociatedObject(view, &readOnlyKey, blocker, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        NSResponder *responder = view.window.firstResponder;
        if ([responder isKindOfClass:NSView.class] && [(NSView *)responder isDescendantOf:view]) {
            [view.window makeFirstResponder:nil];
        }
    }
}

extern "C" int yonder_task_browser_history(void *pointer, int direction) {
    WKWebView *view = (__bridge WKWebView *)pointer;
    int flags = (view.canGoBack ? 1 : 0) | (view.canGoForward ? 2 : 0);
    if (direction == -1 && view.canGoBack) [view goBack];
    if (direction == 1 && view.canGoForward) [view goForward];
    return flags;
}
