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

@interface YonderWechatAuth : NSObject <WXApiDelegate>
@property(nonatomic, copy) NSString *state;
@property(nonatomic, copy) void (^completion)(const char *);
@end

static YonderWechatAuth *pending;

@implementation YonderWechatAuth
- (void)onResp:(BaseResp *)response {
    if (![response isKindOfClass:SendAuthResp.class]) return;
    SendAuthResp *auth = (SendAuthResp *)response;
    if (![self.state isEqualToString:auth.state]) return;
    self.completion(auth.errCode == WXSuccess ? auth.code.UTF8String : nullptr);
}
@end

extern "C" const char *yonder_wechat_app_id() {
    return yonder_wechat_available() ? appID().UTF8String : nullptr;
}

extern "C" void yonder_wechat_authorize(const char *state, void *context,
                                        void (*complete)(void *, const char *)) {
    if (pending) pending.completion(nullptr);
    if (!yonder_wechat_available()) {
        complete(context, nullptr);
        return;
    }
    SendAuthReq *request = [SendAuthReq new];
    request.scope = @"snsapi_userinfo";
    request.state = @(state);
    pending = [YonderWechatAuth new];
    pending.state = request.state;
    __weak YonderWechatAuth *current = pending;
    void (^done)(const char *) = ^(const char *code) {
        if (!pending || pending != current) return;
        pending = nil;
        complete(context, code);
    };
    pending.completion = done;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 300 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        done(nullptr);
    });
    [WXApi sendReq:request completion:^(BOOL accepted) {
        if (!accepted) dispatch_async(dispatch_get_main_queue(), ^{ done(nullptr); });
    }];
}

// Tao routes both scene callbacks through RunEvent::Opened. Ignore unrelated links.
extern "C" void yonder_wechat_open(const char *value) {
    NSURL *url = [NSURL URLWithString:@(value)];
    if ([url.scheme isEqualToString:appID()] && registered()) {
        [WXApi handleOpenURL:url delegate:pending];
    } else if ([url.absoluteString hasPrefix:callback] && registered()) {
        NSUserActivity *activity = [[NSUserActivity alloc] initWithActivityType:NSUserActivityTypeBrowsingWeb];
        activity.webpageURL = url;
        [WXApi handleOpenUniversalLink:activity delegate:pending];
    }
}
