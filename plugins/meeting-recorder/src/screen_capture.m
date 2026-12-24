// macOS 14+ lets the user grant just the window or screen they select. Never
// enumerate other windows or request desktop-wide capture as a fallback.
#import <CoreImage/CoreImage.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

typedef void (*Reply)(void *, int, const void *, size_t);
enum { Frame, Cancelled, Denied, Unsupported, Ended, Failed };

API_AVAILABLE(macos(14.0))
@interface YonderMeetingScreen : NSObject <SCContentSharingPickerObserver, SCStreamOutput, SCStreamDelegate>
@property(nonatomic, copy) NSString *token;
@property(nonatomic) void *context;
@property(nonatomic) Reply reply;
@property(nonatomic, strong) SCStream *stream;
@property(nonatomic) NSTimeInterval lastRequest;
@property(nonatomic, strong) NSData *frame;
@property(nonatomic, strong) NSTimer *timer;
@end

// All session state lives on the main queue. Only frame encoding runs off-main.
API_AVAILABLE(macos(14.0))
static NSMutableDictionary<NSString *, YonderMeetingScreen *> *sessions;
API_AVAILABLE(macos(14.0))
static YonderMeetingScreen *choosing;

@implementation YonderMeetingScreen
- (void)complete:(int)status {
    if (!self.reply) return;
    Reply callback = self.reply;
    self.reply = NULL;
    NSData *bytes = self.frame;
    self.frame = nil;
    callback(self.context, status, bytes.bytes, bytes.length);
}

- (void)close:(int)status {
    if (sessions[self.token] != self) return;
    [sessions removeObjectForKey:self.token];
    [self.timer invalidate];
    self.timer = nil;
    SCContentSharingPicker *picker = SCContentSharingPicker.sharedPicker;
    if (choosing == self) {
        [picker removeObserver:self];
        choosing = nil;
    }
    if (!sessions.count) picker.active = NO;
    [self.stream stopCaptureWithCompletionHandler:nil];
    self.stream = nil;
    self.frame = nil;
    [self complete:status];
}

- (void)choose {
    choosing = self;
    sessions[self.token] = self;
    SCContentSharingPicker *picker = SCContentSharingPicker.sharedPicker;
    SCContentSharingPickerConfiguration *config = [SCContentSharingPickerConfiguration new];
    config.allowedPickerModes = SCContentSharingPickerModeSingleDisplay | SCContentSharingPickerModeSingleWindow;
    config.allowsChangingSelectedContent = NO;
    picker.defaultConfiguration = config;
    [picker addObserver:self];
    picker.active = YES;
    self.lastRequest = NSProcessInfo.processInfo.systemUptime;
    // Release even when the originating webview has disappeared without a close.
    __weak YonderMeetingScreen *weakSelf = self;
    self.timer = [NSTimer scheduledTimerWithTimeInterval:2 repeats:YES block:^(NSTimer * __unused timer) {
        YonderMeetingScreen *session = weakSelf;
        if (session && NSProcessInfo.processInfo.systemUptime - session.lastRequest > (session.stream ? 15 : 120))
            [session close:Failed];
    }];
    [picker present];
}

- (void)contentSharingPicker:(SCContentSharingPicker *)picker didCancelForStream:(SCStream *)stream {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!stream && choosing == self) [self close:Cancelled];
    });
}

- (void)contentSharingPickerStartDidFailWithError:(NSError *)error {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (choosing == self) [self close:error.code == SCStreamErrorUserDeclined ? Denied : Failed];
    });
}

- (void)contentSharingPicker:(SCContentSharingPicker *)picker didUpdateWithFilter:(SCContentFilter *)filter
                   forStream:(SCStream *)stream {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (stream || choosing != self) return;
        choosing = nil;
        [picker removeObserver:self];
        self.lastRequest = NSProcessInfo.processInfo.systemUptime;
        CGSize size = filter.contentRect.size;
        if (size.width <= 0 || size.height <= 0) {
            [self close:Failed];
            return;
        }
        CGFloat scale = MIN(filter.pointPixelScale, 1600.0 / MAX(size.width, size.height));
        SCStreamConfiguration *config = [SCStreamConfiguration new];
        config.width = MAX(2, (NSInteger)(size.width * scale) & ~1);
        config.height = MAX(2, (NSInteger)(size.height * scale) & ~1);
        config.pixelFormat = kCVPixelFormatType_32BGRA;
        config.minimumFrameInterval = CMTimeMake(1, 12);
        config.capturesAudio = NO;
        config.queueDepth = 3;
        self.stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:self];
        dispatch_queue_t queue = dispatch_queue_create("yonder.meeting.screen", DISPATCH_QUEUE_SERIAL);
        if (![self.stream addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:queue error:nil]) {
            [self close:Failed];
            return;
        }
        [self.stream startCaptureWithCompletionHandler:^(NSError *error) {
            if (error) dispatch_async(dispatch_get_main_queue(), ^{
                [self close:error.code == SCStreamErrorUserDeclined ? Denied : Failed];
            });
        }];
    });
}

- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
    dispatch_async(dispatch_get_main_queue(), ^{
        [self close:error.code == SCStreamErrorUserStopped ? Ended : Failed];
    });
}

- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    @autoreleasepool {
        if (type != SCStreamOutputTypeScreen || !CMSampleBufferIsValid(sample)) return;
        NSArray *attachments = (__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample, false);
        NSNumber *status = attachments.firstObject[SCStreamFrameInfoStatus];
        CVImageBufferRef image = CMSampleBufferGetImageBuffer(sample);
        if (!image || !status || status.integerValue != SCFrameStatusComplete) return;
        static CIContext *encoder;
        static CGColorSpaceRef colorSpace;
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            encoder = [CIContext contextWithOptions:nil];
            colorSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        });
        NSData *jpeg = [encoder JPEGRepresentationOfImage:[CIImage imageWithCVImageBuffer:image]
                                             colorSpace:colorSpace options:@{}];
        if (!jpeg.length) return;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self.stream != stream) return;
            self.frame = jpeg;
            [self complete:Frame];
        });
    }
}
@end

void yonder_screen_open(const char *key, void *context, Reply reply) {
    if (@available(macOS 14.0, *)) {
        if (!sessions) sessions = [NSMutableDictionary new];
        NSString *token = [NSString stringWithUTF8String:key];
        if (choosing || sessions[token]) {
            reply(context, Failed, NULL, 0);
            return;
        }
        YonderMeetingScreen *session = [YonderMeetingScreen new];
        session.token = token;
        session.context = context;
        session.reply = reply;
        [session choose];
    } else {
        reply(context, Unsupported, NULL, 0);
    }
}

void yonder_screen_frame(const char *key, void *context, Reply reply) {
    if (@available(macOS 14.0, *)) {
        YonderMeetingScreen *session = sessions[[NSString stringWithUTF8String:key]];
        if (session) {
            session.lastRequest = NSProcessInfo.processInfo.systemUptime;
            NSData *bytes = session.frame;
            session.frame = nil;
            reply(context, Frame, bytes.bytes, bytes.length);
            return;
        }
    }
    reply(context, Ended, NULL, 0);
}

void yonder_screen_close(const char *key) {
    if (@available(macOS 14.0, *)) {
        [sessions[[NSString stringWithUTF8String:key]] close:Cancelled];
    }
}
