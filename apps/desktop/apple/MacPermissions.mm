#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <AVFoundation/AVFoundation.h>
#import <ServiceManagement/ServiceManagement.h>

extern "C" bool yonder_desktop_screen_capture_allowed(void);
extern "C" bool yonder_desktop_accessibility_trusted(void);

// The only draggable object is this signed app's own bundle. macOS owns the
// destination, confirmation and toggles. Nothing on this path grants access.
@interface YonderPermissionCard : NSVisualEffectView <NSDraggingSource>
@property(nonatomic) BOOL draggable;
@property(nonatomic, strong) NSImageView *icon;
@property(nonatomic, strong) NSTextField *label;
@end

@implementation YonderPermissionCard
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (NSView *)hitTest:(NSPoint)point {
    NSView *hit = [super hitTest:point];
    return hit && self.draggable ? self : hit;
}
- (void)resetCursorRects {
    if (self.draggable) [self addCursorRect:self.bounds cursor:NSCursor.openHandCursor];
}
- (void)mouseDown:(NSEvent *)event {}
- (void)scrollWheel:(NSEvent *)event {
    // Yield the covered rows to Settings. Never synthesize cross-app input.
    if (event.scrollingDeltaY != 0) [self.window close];
}
- (void)mouseDragged:(NSEvent *)event {
    if (!self.draggable) return;
    NSDraggingItem *item = [[NSDraggingItem alloc] initWithPasteboardWriter:NSBundle.mainBundle.bundleURL];
    NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
    NSImage *icon = self.icon.image;
    NSAttributedString *name = self.label.attributedStringValue;
    NSSize size = NSMakeSize(ceil(name.size.width) + 42, 36);
    NSImage *preview = [NSImage imageWithSize:size flipped:NO drawingHandler:^BOOL(NSRect) {
        [icon drawInRect:NSMakeRect(0, 2, 32, 32)];
        [name drawAtPoint:NSMakePoint(39, floor((36 - name.size.height) / 2))];
        return YES;
    }];
    CGFloat offset = MIN(MAX(16, point.x - NSMinX(self.icon.frame)), size.width - 8);
    [item setDraggingFrame:NSMakeRect(point.x - offset, point.y - 18, size.width, size.height) contents:preview];
    [self beginDraggingSessionWithItems:@[item] event:event source:self];
}
- (void)draggingSession:(NSDraggingSession *)session willBeginAtPoint:(NSPoint)point {
    // On a long list the final rows may extend underneath the guide.
    self.window.alphaValue = 0;
}
- (NSDragOperation)draggingSession:(NSDraggingSession *)session
    sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
    return context == NSDraggingContextOutsideApplication ? (NSDragOperationCopy | NSDragOperationGeneric) : NSDragOperationNone;
}
- (void)draggingSession:(NSDraggingSession *)session endedAtPoint:(NSPoint)point operation:(NSDragOperation)operation {
    if (operation != NSDragOperationNone) [self.window close];
    else self.window.alphaValue = 1;
}
@end

// AppKit child windows cannot cross processes. Track one visible Settings window
// by ID, without screen images, global input monitors or a permission request.
@interface YonderPermissionPanel : NSPanel
@property(nonatomic, strong) NSTimer *timer;
@property(nonatomic) NSTimeInterval opened;
@property(nonatomic) NSTimeInterval nextTitleCheck;
@property(nonatomic) CGWindowID target;
@property(nonatomic) BOOL bottomAligned;
@property(nonatomic) bool (*granted)(void);
@property(nonatomic, copy) NSString *page;
@end

@implementation YonderPermissionPanel
- (void)close {
    [self.timer invalidate];
    self.timer = nil;
    [super close];
}

- (void)readPage:(NSString *)title {
    if (title.length == 0 || !self.timer) return;
    // Cold launches can report the privacy overview before the deep link lands.
    if (!self.page && ([title hasPrefix:@"隐私"] || [title hasPrefix:@"隱私"] ||
                       [title hasPrefix:@"Privacy"] || [title isEqual:@"系统设置"] ||
                       [title isEqual:@"System Settings"])) return;
    if (!self.page) self.page = title;
    else if (![self.page isEqualToString:title]) [self close];
}

- (void)checkPage:(NSString *)title pid:(pid_t)pid {
    if (title.length) {
        [self readPage:title];
        return;
    }
    if (!yonder_desktop_accessibility_trusted()) return;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
        AXUIElementRef app = AXUIElementCreateApplication(pid);
        AXUIElementSetMessagingTimeout(app, 0.12);
        CFTypeRef main = nullptr, value = nullptr;
        AXUIElementCopyAttributeValue(app, kAXMainWindowAttribute, &main);
        if (main) {
            AXUIElementSetMessagingTimeout((AXUIElementRef)main, 0.12);
            AXUIElementCopyAttributeValue((AXUIElementRef)main, kAXTitleAttribute, &value);
            CFRelease(main);
        }
        CFRelease(app);
        id name = CFBridgingRelease(value);
        dispatch_async(dispatch_get_main_queue(), ^{
            if ([name isKindOfClass:NSString.class]) [self readPage:name];
        });
    });
}

- (void)follow:(NSTimer *)timer {
    NSTimeInterval elapsed = NSProcessInfo.processInfo.systemUptime - self.opened;
    NSRunningApplication *app = NSWorkspace.sharedWorkspace.frontmostApplication;
    if (elapsed > (self.page ? 60 : 20) || ![app.bundleIdentifier isEqual:@"com.apple.systempreferences"] || app.hidden) {
        if (self.target || elapsed > 4) [self close];
        return;
    }
    CGWindowListOption options = self.target ? kCGWindowListOptionIncludingWindow :
        kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements;
    NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(options, self.target));
    for (NSDictionary *window in windows) {
        if ([window[(id)kCGWindowOwnerPID] intValue] != app.processIdentifier ||
            [window[(id)kCGWindowLayer] intValue] != 0 || ![window[(id)kCGWindowIsOnscreen] boolValue]) continue;
        CGRect frame;
        if (!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)window[(id)kCGWindowBounds], &frame) ||
            frame.size.width < 480 || frame.size.height < 320) continue;
        if (!self.target) {
            self.target = [window[(id)kCGWindowNumber] unsignedIntValue];
            self.nextTitleCheck = elapsed + 1;
        }
        frame.origin.y = NSMaxY(NSScreen.screens.firstObject.frame) - NSMaxY(frame);
        NSScreen *screen = nil;
        CGFloat area = 0;
        for (NSScreen *candidate in NSScreen.screens) {
            NSRect overlap = NSIntersectionRect(frame, candidate.visibleFrame);
            if (NSWidth(overlap) * NSHeight(overlap) > area) {
                screen = candidate;
                area = NSWidth(overlap) * NSHeight(overlap);
            }
        }
        if (!screen) break;
        if (elapsed > self.nextTitleCheck) {
            if (self.granted && self.granted()) {
                [self close];
                return;
            }
            self.nextTitleCheck = elapsed + 0.35;
            [self checkPage:window[(id)kCGWindowName] pid:app.processIdentifier];
            if (!self.timer) return;
        }
        // Standard Settings layout: 224 pt sidebar, 20 pt content insets.
        CGFloat inset = MIN(244, NSWidth(frame) - 386);
        CGFloat width = NSWidth(frame) - inset - 20;
        CGFloat height = NSHeight(self.frame);
        // Leave the add/remove controls accessible below a long Full Disk Access list.
        CGFloat bottom = MAX(NSMinY(frame), NSMinY(screen.visibleFrame)) + 36;
        CGFloat y = self.bottomAligned ? bottom : MAX(bottom, NSMaxY(frame) - 280 - height);
        NSRect next = NSMakeRect(NSMinX(frame) + inset, y, width, height);
        if (!NSEqualRects(next, self.frame)) [self setFrame:next display:YES];
        else if (!NSEvent.pressedMouseButtons) timer.fireDate = [NSDate dateWithTimeIntervalSinceNow:0.1];
        if (!self.visible) [self orderWindow:NSWindowAbove relativeTo:self.target];
        return;
    }
    if (self.target || elapsed > 4) [self close];
}
@end

namespace {
__weak YonderPermissionPanel *activeGuide;

NSURL *systemSettingsURL(NSString *pane) {
    return [NSURL URLWithString:[@"x-apple.systempreferences:" stringByAppendingString:pane]];
}

bool openSystemSettings(NSString *pane) {
    if (NSThread.isMainThread) [activeGuide close];
    return [NSWorkspace.sharedWorkspace openURL:systemSettingsURL(pane)];
}

BOOL isAppBundle() {
    return [NSBundle.mainBundle.bundleURL.pathExtension isEqualToString:@"app"];
}

BOOL isYonderDesktopBundle() {
    return isAppBundle() && [NSBundle.mainBundle.bundleIdentifier isEqualToString:@"dev.yonder.desktop"];
}

bool openPermissionGuide(NSString *pane, NSString *title, NSString *instruction = nil,
                         bool (*granted)(void) = nullptr) {
    if (!NSThread.isMainThread) {
        __block bool opened;
        dispatch_sync(dispatch_get_main_queue(), ^{
            opened = openPermissionGuide(pane, title, instruction, granted);
        });
        return opened;
    }

    if (!openSystemSettings(pane)) return false;
    if (granted && granted()) return true;
    BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
    NSURL *bundle = NSBundle.mainBundle.bundleURL;
    NSString *name = [NSFileManager.defaultManager displayNameAtPath:bundle.path].stringByDeletingPathExtension;
    NSTextField *label = [NSTextField labelWithString:name];
    label.font = [NSFont systemFontOfSize:14];
    NSString *action = [NSString stringWithFormat:chinese ? @"将 %@ 拖到上方列表，允许%@" :
        @"Drag %@ to the list above to allow %@", name, title];
    NSTextField *hint = [NSTextField labelWithString:instruction ?: action];
    hint.font = [NSFont systemFontOfSize:14];
    NSRect bounds = NSMakeRect(0, 0, 480, 96);
    YonderPermissionPanel *guide = [[YonderPermissionPanel alloc] initWithContentRect:bounds
        styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
        backing:NSBackingStoreBuffered defer:NO];
    activeGuide = guide;
    guide.accessibilityLabel = title;
    guide.granted = granted;
    guide.releasedWhenClosed = NO;
    guide.hidesOnDeactivate = NO;
    guide.level = NSNormalWindowLevel;
    guide.backgroundColor = NSColor.clearColor;
    guide.opaque = NO;
    guide.hasShadow = YES;
    guide.animationBehavior = NSWindowAnimationBehaviorNone;
    guide.collectionBehavior = NSWindowCollectionBehaviorTransient | NSWindowCollectionBehaviorIgnoresCycle;
    if (@available(macOS 13.0, *)) guide.collectionBehavior |= NSWindowCollectionBehaviorCanJoinAllApplications;

    YonderPermissionCard *card = [[YonderPermissionCard alloc] initWithFrame:bounds];
    card.material = NSVisualEffectMaterialPopover;
    card.state = NSVisualEffectStateActive;
    card.wantsLayer = YES;
    card.layer.cornerRadius = 13;
    card.layer.borderWidth = 0.5;
    card.layer.borderColor = NSColor.separatorColor.CGColor;
    card.layer.masksToBounds = YES;
    card.draggable = !instruction;
    card.icon = [[NSImageView alloc] initWithFrame:NSMakeRect(10, 8, 34, 34)];
    card.icon.image = [NSWorkspace.sharedWorkspace iconForFile:bundle.path];
    card.icon.imageScaling = NSImageScaleProportionallyUpOrDown;
    card.icon.accessibilityLabel = name;
    [card addSubview:card.icon];
    card.label = label;
    label.frame = NSMakeRect(48, 15, 418, 20);
    label.autoresizingMask = NSViewWidthSizable;
    [card addSubview:label];

    NSImageView *arrow = [[NSImageView alloc] initWithFrame:NSMakeRect(10, 51, 34, 38)];
    arrow.image = [NSImage imageWithSize:arrow.frame.size flipped:NO drawingHandler:^BOOL(NSRect) {
        NSPoint points[] = {{17, 34}, {29, 21}, {22, 21}, {22, 5}, {12, 5}, {12, 21}, {5, 21}};
        NSBezierPath *path = [NSBezierPath bezierPath];
        [path appendBezierPathWithPoints:points count:7];
        [path closePath];
        path.lineJoinStyle = NSLineJoinStyleRound;
        path.lineWidth = 6;
        [NSColor.whiteColor setStroke];
        [path stroke];
        path.lineWidth = 2;
        [NSColor.systemBlueColor set];
        [path stroke];
        [path fill];
        return YES;
    }];
    [card addSubview:arrow];
    hint.frame = NSMakeRect(48, 58, 418, 20);
    hint.autoresizingMask = NSViewWidthSizable;
    hint.lineBreakMode = NSLineBreakByTruncatingTail;
    [card addSubview:hint];
    guide.contentView = card;
    guide.opened = NSProcessInfo.processInfo.systemUptime;
    guide.bottomAligned = [pane hasSuffix:@"?Privacy_AllFiles"];
    guide.timer = [NSTimer timerWithTimeInterval:1.0 / 30 target:guide selector:@selector(follow:)
        userInfo:nil repeats:YES];
    [NSRunLoop.mainRunLoop addTimer:guide.timer forMode:NSRunLoopCommonModes];
    return true;
}
}

extern "C" bool yonder_mac_open_permissions(int permission) {
    BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
    switch (permission) {
        case 0:
            return openSystemSettings(@"com.apple.preference.security?Privacy_Microphone");
        case 1:
            if (@available(macOS 13.0, *)) return openSystemSettings(@"com.apple.Notifications-Settings.extension");
            return openSystemSettings(@"com.apple.preference.notifications");
        case 2:
            return isYonderDesktopBundle() && openPermissionGuide(@"com.apple.preference.security?Privacy_ScreenCapture",
                chinese ? @"屏幕录制" : @"Screen Recording", nil, yonder_desktop_screen_capture_allowed);
        case 3:
            return isYonderDesktopBundle() && openPermissionGuide(@"com.apple.preference.security?Privacy_Accessibility",
                chinese ? @"辅助功能" : @"Accessibility", nil, yonder_desktop_accessibility_trusted);
        case 4:
            return isYonderDesktopBundle() && openPermissionGuide(@"com.apple.preference.security?Privacy_AllFiles",
                chinese ? @"完全磁盘访问" : @"Full Disk Access");
        default:
            return false;
    }
}

extern "C" bool yonder_apple_open_resource_settings(int resource) {
    BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
    switch (resource) {
        case 0:
            return openPermissionGuide(@"com.apple.preference.security?Privacy_Calendars",
                chinese ? @"日历" : @"Calendars", chinese ? @"选择「完全访问」" : @"Choose Full Access");
        case 1:
            return openPermissionGuide(@"com.apple.preference.security?Privacy_Photos",
                chinese ? @"照片" : @"Photos", chinese ? @"允许访问照片" : @"Allow access to photos");
        case 2:
            return openPermissionGuide(@"com.apple.preference.security?Privacy_Automation",
                chinese ? @"自动化" : @"Automation", chinese ? @"展开并开启「备忘录」" : @"Expand and enable Notes");
        case 3:
            return openSystemSettings(@"com.apple.preference.security?Privacy");
        case 4:
            return openSystemSettings(@"com.apple.preference.security?Privacy_Contacts");
        case 5:
            return openSystemSettings(@"com.apple.preference.security?Privacy_Reminders");
        case 6:
            return openSystemSettings(@"com.apple.preference.security?Privacy_Automation");
        default:
            return false;
    }
}

extern "C" int yonder_mac_desktop_screen_recording_status() {
    if (!isYonderDesktopBundle()) return -1;
    return yonder_desktop_screen_capture_allowed() ? 1 : 0;
}

extern "C" int yonder_mac_desktop_accessibility_status() {
    if (!isYonderDesktopBundle()) return -1;
    return yonder_desktop_accessibility_trusted() ? 1 : 0;
}

extern "C" bool yonder_mac_full_disk_access_probe_supported() {
    // macOS 27.3 adds per-folder grants, so opening protected directories can no longer
    // distinguish full access from partial access.
    if (@available(macOS 27.3, *)) return false;
    return isYonderDesktopBundle();
}

extern "C" int yonder_mac_microphone_status() {
    switch ([AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio]) {
        case AVAuthorizationStatusNotDetermined: return 0;
        case AVAuthorizationStatusAuthorized: return 1;
        case AVAuthorizationStatusDenied:
        case AVAuthorizationStatusRestricted: return 2;
        default: return -1;
    }
}

extern "C" void yonder_mac_request_microphone(void *context, void (*complete)(void *, bool)) {
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio
        completionHandler:^(BOOL granted) { complete(context, granted); }];
}

extern "C" int yonder_mac_login_item_status() {
    if (@available(macOS 13.0, *)) {
        if (isAppBundle()) return (int)SMAppService.mainAppService.status;
    }
    return -1;
}

extern "C" bool yonder_mac_set_login_item(bool enabled) {
    if (@available(macOS 13.0, *)) {
        if (!isAppBundle()) return false;
        SMAppService *service = SMAppService.mainAppService;
        if (enabled && service.status == SMAppServiceStatusRequiresApproval) {
            [SMAppService openSystemSettingsLoginItems];
            return true;
        }
        if (enabled && service.status != SMAppServiceStatusEnabled) {
            return [service registerAndReturnError:nil];
        }
        if (!enabled && (service.status == SMAppServiceStatusEnabled ||
            service.status == SMAppServiceStatusRequiresApproval)) {
            return [service unregisterAndReturnError:nil];
        }
        return true;
    }
    return false;
}

extern "C" char *yonder_pick_read_folder(bool *cancelled) {
    *cancelled = false;
    @autoreleasepool {
        NSOpenPanel *panel = [NSOpenPanel openPanel];
        panel.canChooseFiles = NO;
        panel.canChooseDirectories = YES;
        panel.allowsMultipleSelection = NO;
        panel.canCreateDirectories = NO;
        if (!panel) return nullptr;
        NSModalResponse response = [panel runModal];
        *cancelled = response == NSModalResponseCancel;
        if (response != NSModalResponseOK) return nullptr;
        const char *path = panel.URL.fileSystemRepresentation;
        return path ? strdup(path) : nullptr;
    }
}

extern "C" void yonder_release_read_folder(char *path) { free(path); }

extern "C" char *yonder_pick_chat_files(void) {
    @autoreleasepool {
        NSOpenPanel *panel = [NSOpenPanel openPanel];
        panel.canChooseFiles = YES;
        panel.canChooseDirectories = NO;
        panel.allowsMultipleSelection = YES;
        if ([panel runModal] != NSModalResponseOK) return strdup("[]");
        NSMutableArray *paths = [NSMutableArray array];
        for (NSURL *url in panel.URLs) {
            if (url.isFileURL && url.path) [paths addObject:url.path];
        }
        NSData *json = [NSJSONSerialization dataWithJSONObject:paths options:0 error:nil];
        if (!json) return nullptr;
        return strndup((const char *)json.bytes, json.length);
    }
}
