#import <UIKit/UIKit.h>
#import <WechatOpenSDK/WXApi.h>

static NSString *const callback = @"https://yonderbot.net/wechat/";
static NSString *appID() {
    return [NSBundle.mainBundle objectForInfoDictionaryKey:@"YonderWechatAppID"];
}

static BOOL registered() {
    static BOOL ok;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        ok = [NSBundle.mainBundle.bundleIdentifier isEqualToString:@"net.yonderbot.app"] &&
             appID().length && [WXApi registerApp:appID() universalLink:callback];
    });
    return ok;
}

extern "C" bool yonder_wechat_available() {
    return registered() && [WXApi isWXAppInstalled] && [WXApi isWXAppSupportApi];
}

extern "C" void yonder_wechat_send(bool timeline, const char *text, const char *url,
                                    void *context, void (*complete)(void *, bool)) {
    if (!yonder_wechat_available()) {
        complete(context, false);
        return;
    }
    SendMessageToWXReq *request = [SendMessageToWXReq new];
    request.scene = timeline ? WXSceneTimeline : WXSceneSession;
    request.bText = !*url;
    if (request.bText) {
        request.text = @(text);
    } else {
        WXWebpageObject *page = [WXWebpageObject object];
        page.webpageUrl = @(url);
        request.message = [WXMediaMessage message];
        request.message.title = @(text);
        request.message.mediaObject = page;
    }
    [WXApi sendReq:request completion:^(BOOL accepted) { complete(context, accepted); }];
}

// Tao routes both scene callbacks through RunEvent::Opened. Ignore unrelated links.
extern "C" void yonder_wechat_open(const char *value) {
    NSURL *url = [NSURL URLWithString:@(value)];
    if ([url.scheme isEqualToString:appID()] && registered()) {
        [WXApi handleOpenURL:url delegate:nil];
    } else if ([url.absoluteString hasPrefix:callback] && registered()) {
        NSUserActivity *activity = [[NSUserActivity alloc] initWithActivityType:NSUserActivityTypeBrowsingWeb];
        activity.webpageURL = url;
        [WXApi handleOpenUniversalLink:activity delegate:nil];
    }
}
