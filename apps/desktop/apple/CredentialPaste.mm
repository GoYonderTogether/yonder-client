#import <WebKit/WebKit.h>
#import <TargetConditionals.h>

#if TARGET_OS_IOS
static UIView *focusedView(UIView *view) {
    if (view.isFirstResponder) return view;
    for (UIView *child in view.subviews) {
        if (UIView *active = focusedView(child)) return active;
    }
    return nil;
}
#endif

// Use the same edit action as Paste in the system menu. The bridge has no
// clipboard read permission and never receives the credential, even on success.
extern "C" void yonder_paste_credential(void *reference) {
    WKWebView *view = (__bridge WKWebView *)reference;
    if (!view.window.isKeyWindow) return;
    NSString *ready = @"navigator.userActivation?.isActive === true && "
                        "document.activeElement.matches('input[data-credential-paste]:enabled:not([readonly])')";
    [view evaluateJavaScript:ready completionHandler:^(id result, NSError *error) {
        if (error || ![result isEqual:@YES] || !view.window.isKeyWindow) return;
#if TARGET_OS_IOS
        UIView *editor = focusedView(view);
        if (editor && [editor respondsToSelector:@selector(paste:)]) {
            [UIApplication.sharedApplication sendAction:@selector(paste:) to:editor from:view forEvent:nil];
        }
#else
        if (view.window.firstResponder == view) {
            [NSApp sendAction:@selector(paste:) to:view from:view];
        }
#endif
    }];
}
