#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

// WKWebView reports the keyboard to the page only after it has finished moving, and reveals the
// focused field by scrolling the whole document. Both made the composer jump after the keyboard
// had already settled. This tells the page where the keyboard will end and how long it takes the
// moment it starts, so the page moves its bottom container in the same animation, and holds the
// document still while the keyboard is up so nothing else shifts.
static id yonderNilInputAccessoryView(id self, SEL _cmd) {
    return nil;
}

static UIView *yonderContentView(WKWebView *webView) {
    for (UIView *subview in webView.scrollView.subviews) {
        if ([NSStringFromClass([subview class]) hasPrefix:@"WKContent"]) {
            return subview;
        }
    }
    return nil;
}

// wry overrides inputAccessoryView on WKWebView, not on WKContentView (the actual first responder
// inside scrollView.subviews), so iOS still renders the ^ v ✓ accessory bar unless WKContentView
// itself returns nil.
static void yonderDisableInputAccessory(WKWebView *webView) {
    UIView *contentView = yonderContentView(webView);
    if (contentView == nil) return;
    // Use object_getClass so we subclass any active KVO NSKVONotifying_* class instead of clobbering it.
    Class origClass = object_getClass(contentView);
    if (origClass == nil) return;
    NSString *className = NSStringFromClass(origClass);
    if ([className hasSuffix:@"_YonderNoAccessory"]) return;
    NSString *subName = [className stringByAppendingString:@"_YonderNoAccessory"];
    Class subClass = objc_getClass(subName.UTF8String);
    if (subClass == nil) {
        subClass = objc_allocateClassPair(origClass, subName.UTF8String, 0);
        if (subClass == nil) return;
        class_addMethod(subClass, @selector(inputAccessoryView), (IMP)yonderNilInputAccessoryView, "@@:");
        objc_registerClassPair(subClass);
    }
    object_setClass(contentView, subClass);
}

@interface YonderImeResetHandler : NSObject <WKScriptMessageHandler>
@property(nonatomic, weak) WKWebView *webView;
@end

@implementation YonderImeResetHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    WKWebView *view = self.webView;
    if (view == nil) return;
    UIView *content = yonderContentView(view);
    if (content != nil && [content respondsToSelector:@selector(unmarkText)]) {
        [(id<UITextInput>)content unmarkText];
    }
}

@end

@interface YonderKeyboardFollower : NSObject
@property(nonatomic, weak) WKWebView *webView;
@property(nonatomic) BOOL pinned;
@end

@implementation YonderKeyboardFollower

- (instancetype)initWithWebView:(WKWebView *)webView {
    if ((self = [super init])) {
        _webView = webView;
        // Only lock the document. Media viewers still handle their own two-finger gestures.
        webView.scrollView.pinchGestureRecognizer.enabled = NO;
        yonderDisableInputAccessory(webView);
        YonderImeResetHandler *imeReset = [[YonderImeResetHandler alloc] init];
        imeReset.webView = webView;
        [webView.configuration.userContentController addScriptMessageHandler:imeReset name:@"yonderImeReset"];
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(keyboardWillChange:)
                                                   name:UIKeyboardWillChangeFrameNotification
                                                 object:nil];
        [NSNotificationCenter.defaultCenter addObserver:self
                                               selector:@selector(applicationDidBecomeActive)
                                                   name:UIApplicationDidBecomeActiveNotification
                                                 object:nil];
        [webView.scrollView addObserver:self forKeyPath:@"contentOffset" options:0 context:nil];
    }
    return self;
}

- (void)applicationDidBecomeActive {
    [self.webView evaluateJavaScript:@"window.dispatchEvent(new Event('yonder-foreground'))"
                   completionHandler:nil];
}

- (void)keyboardWillChange:(NSNotification *)notification {
    WKWebView *view = self.webView;
    UIScreen *screen = view.window.windowScene.screen;
    if (view == nil || screen == nil) return;
    yonderDisableInputAccessory(view);
    CGRect end = [notification.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    // A hardware keyboard's shortcut bar and a dismissal both end at or below the bottom edge.
    CGRect keyboard = [view convertRect:end fromCoordinateSpace:screen.coordinateSpace];
    CGFloat overlap = CGRectIsEmpty(end) ? 0 : MAX(0, CGRectGetMaxY(view.bounds) - CGRectGetMinY(keyboard));
    double duration = [notification.userInfo[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
    BOOL wasPinned = self.pinned;
    if (overlap == 0) self.pinned = NO;
    // Only a page that takes over keyboard avoidance (the app shell cancels the event) is held
    // still; sign-in and other plain pages keep WebKit's own scrolling to reach their fields.
    NSString *script = [NSString
        stringWithFormat:@"!window.dispatchEvent(new CustomEvent('yonder-keyboard',{cancelable:true,detail:{height:%.1f,duration:%.0f}}))",
                         overlap, duration * 1000];
    __weak YonderKeyboardFollower *weakSelf = self;
    [view evaluateJavaScript:script
           completionHandler:^(id handled, NSError *error) {
             YonderKeyboardFollower *strongSelf = weakSelf;
             if (strongSelf == nil || overlap == 0) return;
             strongSelf.pinned = [handled isKindOfClass:NSNumber.class] && [handled boolValue];
             if (strongSelf.pinned) [strongSelf holdStill];
           }];
    // WebKit can leave the document scrolled after the keyboard goes; settle it once it has.
    if (overlap == 0 && wasPinned)
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)((duration + 0.05) * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
                         [weakSelf holdStill];
                       });
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context {
    if (self.pinned) [self holdStill];
}

- (void)holdStill {
    UIScrollView *scroll = self.webView.scrollView;
    CGPoint rest = CGPointMake(-scroll.adjustedContentInset.left, -scroll.adjustedContentInset.top);
    if (!CGPointEqualToPoint(scroll.contentOffset, rest)) scroll.contentOffset = rest;
}

@end

static YonderKeyboardFollower *follower;

extern "C" void yonder_ios_follow_keyboard(void *webview) {
    if (follower != nil) return;
    follower = [[YonderKeyboardFollower alloc] initWithWebView:(__bridge WKWebView *)webview];
}
