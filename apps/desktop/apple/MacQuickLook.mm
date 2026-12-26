#import <AppKit/AppKit.h>
#import <Quartz/Quartz.h>

@interface YonderFilePreviewPanel : NSPanel <NSWindowDelegate>
@property(nonatomic, assign) void (*finished)(void);
@end

// AppKit owns no strong reference to a window with releasedWhenClosed disabled.
static YonderFilePreviewPanel *currentPreview;

@implementation YonderFilePreviewPanel
- (void)cancelOperation:(id)sender {
    [self close];
}
- (void)windowWillClose:(NSNotification *)notification {
    [(QLPreviewView *)self.contentView close];
    [self.parentWindow removeChildWindow:self];
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    if (self.finished) self.finished();
    currentPreview = nil;
}
- (void)endPreview:(NSNotification *)notification {
    [self close];
}
@end

extern "C" void yonder_mac_preview_close(void) {
    [currentPreview close];
}

extern "C" bool yonder_mac_preview(void *webview, const char *path, void (*finished)(void)) {
    NSWindow *owner = ((__bridge NSView *)webview).window;
    if (!owner || !owner.isVisible || ![NSThread isMainThread]) return false;
    NSURL *url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:path] isDirectory:NO];
    NSRect screen = (owner.screen ?: NSScreen.mainScreen).visibleFrame;
    NSRect frame = NSMakeRect(0, 0, MIN(1000, screen.size.width * 0.84), MIN(780, screen.size.height * 0.82));
    QLPreviewView *view = [[QLPreviewView alloc] initWithFrame:frame style:QLPreviewViewStyleNormal];
    if (!view) return false;
    view.shouldCloseWithWindow = NO;
    view.autostarts = NO;
    [currentPreview close];
    currentPreview = [[YonderFilePreviewPanel alloc] initWithContentRect:frame
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    currentPreview.releasedWhenClosed = NO;
    currentPreview.hidesOnDeactivate = NO;
    currentPreview.delegate = currentPreview;
    currentPreview.finished = finished;
    currentPreview.title = url.lastPathComponent;
    currentPreview.contentView = view;
    [currentPreview setFrameOrigin:NSMakePoint(NSMidX(screen) - NSWidth(currentPreview.frame) / 2,
                                               NSMidY(screen) - NSHeight(currentPreview.frame) / 2)];
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:currentPreview selector:@selector(endPreview:) name:NSWindowWillCloseNotification object:owner];
    [center addObserver:currentPreview selector:@selector(endPreview:) name:NSApplicationWillTerminateNotification object:nil];
    [owner addChildWindow:currentPreview ordered:NSWindowAbove];
    [currentPreview makeKeyAndOrderFront:nil];
    view.previewItem = url;
    return true;
}
