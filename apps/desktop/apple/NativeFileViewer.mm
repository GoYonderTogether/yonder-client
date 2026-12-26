#import <AVFoundation/AVFoundation.h>
#import <AVKit/AVKit.h>
#import <QuickLook/QuickLook.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

static UIViewController *yonder_top_presenter(void *webview) {
    WKWebView *view = (__bridge WKWebView *)webview;
    UIViewController *presenter = view.window.rootViewController;
    while (presenter.presentedViewController != nil &&
           !presenter.presentedViewController.isBeingDismissed) {
        presenter = presenter.presentedViewController;
    }
    if (presenter.viewIfLoaded.window == nil) {
        return nil;
    }
    return presenter;
}

static __weak UIViewController *verifiedPreview;

@interface YonderPreviewLease : NSObject
@property (nonatomic, strong) NSURL *file;
@end

@implementation YonderPreviewLease
- (void)dealloc {
    if (_file) [[NSFileManager defaultManager] removeItemAtURL:_file error:nil];
}
@end

static void retainTemporaryFile(UIViewController *controller, NSURL *file) {
    static const void *key = &key;
    YonderPreviewLease *lease = [YonderPreviewLease new];
    lease.file = file;
    objc_setAssociatedObject(controller, key, lease, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    verifiedPreview = controller;
}

static bool presentPlayer(UIViewController *presenter, NSURL *url, bool temporary) {
    if (!presenter || !url || presenter.presentedViewController ||
        [presenter isKindOfClass:AVPlayerViewController.class] ||
        [presenter isKindOfClass:QLPreviewController.class]) return false;

    NSError *audioError = nil;
    AVAudioSession *session = [AVAudioSession sharedInstance];
    [session setCategory:AVAudioSessionCategoryPlayback error:&audioError];
    [session setActive:YES error:&audioError];

    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:nil];
    AVPlayerItem *item = [AVPlayerItem playerItemWithAsset:asset];
    AVPlayer *player = [AVPlayer playerWithPlayerItem:item];

    AVPlayerViewController *controller = [[AVPlayerViewController alloc] init];
    if (temporary) retainTemporaryFile(controller, url);
    controller.player = player;
    controller.allowsPictureInPicturePlayback = YES;
    controller.modalPresentationStyle = UIModalPresentationFullScreen;

    [presenter presentViewController:controller animated:YES completion:^{
        [player play];
    }];
    return true;
}

extern "C" bool yonder_ios_present_avplayer(void *webview, const char *url_utf8) {
    if (!webview || !url_utf8) return false;
    NSString *urlString = [NSString stringWithUTF8String:url_utf8];
    return urlString && presentPlayer(yonder_top_presenter(webview), [NSURL URLWithString:urlString], false);
}

@interface YonderQuickLookItem : NSObject <QLPreviewItem>
@property (nonatomic, strong) NSURL *previewItemURL;
@property (nonatomic, strong) NSString *previewItemTitle;
@end

@implementation YonderQuickLookItem
@end

@interface YonderQuickLookSource : NSObject <QLPreviewControllerDataSource>
@property (nonatomic, strong) YonderQuickLookItem *item;
@end

@implementation YonderQuickLookSource
- (NSInteger)numberOfPreviewItemsInPreviewController:(QLPreviewController *)controller {
    (void)controller;
    return self.item ? 1 : 0;
}

- (id<QLPreviewItem>)previewController:(QLPreviewController *)controller previewItemAtIndex:(NSInteger)index {
    (void)controller;
    (void)index;
    return self.item;
}
@end

static const void *kYonderQuickLookSourceKey = &kYonderQuickLookSourceKey;


extern "C" void yonder_ios_clear_verified_preview(void) {
    UIViewController *preview = verifiedPreview;
    if ([preview isKindOfClass:AVPlayerViewController.class]) {
        [((AVPlayerViewController *)preview).player pause];
    }
    [preview dismissViewControllerAnimated:NO completion:nil];
}

extern "C" bool yonder_ios_present_quicklook(void *webview, const char *file_path_utf8, const char *title_utf8, bool temporary) {
    if (webview == NULL || file_path_utf8 == NULL) return false;
    NSString *path = [NSString stringWithUTF8String:file_path_utf8];
    if (path.length == 0 || ![[NSFileManager defaultManager] fileExistsAtPath:path]) {
        return false;
    }
    NSURL *fileURL = [NSURL fileURLWithPath:path isDirectory:NO];
    NSString *title = title_utf8 ? [NSString stringWithUTF8String:title_utf8] : path.lastPathComponent;

    UIViewController *presenter = yonder_top_presenter(webview);
    if (!presenter || [presenter isKindOfClass:AVPlayerViewController.class]) return false;
    if (temporary && [@[@"mp4", @"mov", @"m4v"] containsObject:fileURL.pathExtension.lowercaseString]) {
        return presentPlayer(presenter, fileURL, true);
    }

    YonderQuickLookItem *item = [[YonderQuickLookItem alloc] init];
    item.previewItemURL = fileURL;
    item.previewItemTitle = title;

    if ([presenter isKindOfClass:QLPreviewController.class] || presenter.presentedViewController ||
        ![QLPreviewController canPreviewItem:item]) return false;
    YonderQuickLookSource *source = [[YonderQuickLookSource alloc] init];
    source.item = item;

    QLPreviewController *controller = [[QLPreviewController alloc] init];
    if (temporary) retainTemporaryFile(controller, fileURL);
    controller.dataSource = source;
    objc_setAssociatedObject(controller, kYonderQuickLookSourceKey, source, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    controller.modalPresentationStyle = UIModalPresentationPageSheet;

    [presenter presentViewController:controller animated:YES completion:nil];
    return true;
}
