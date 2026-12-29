#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

extern "C" bool yonder_ios_share_sheet(void *webview, const char *text, bool asURL) {
    WKWebView *view = (__bridge WKWebView *)webview;
    UIViewController *presenter = view.window.rootViewController;
    while (presenter.presentedViewController != nil) {
        presenter = presenter.presentedViewController;
    }
    NSString *content = [NSString stringWithUTF8String:text];
    id item = asURL ? (id)[NSURL URLWithString:content] : content;
    if (item == nil || presenter.viewIfLoaded.window == nil ||
        [presenter isKindOfClass:UIActivityViewController.class]) {
        return false;
    }

    UIActivityViewController *sheet =
        [[UIActivityViewController alloc] initWithActivityItems:@[item] applicationActivities:nil];
    sheet.popoverPresentationController.sourceView = view;
    sheet.popoverPresentationController.sourceRect =
        CGRectMake(CGRectGetMidX(view.bounds), CGRectGetMidY(view.bounds), 1, 1);
    [presenter presentViewController:sheet animated:YES completion:nil];
    return true;
}
