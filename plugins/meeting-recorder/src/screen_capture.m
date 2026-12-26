// macOS 14+ lets the user grant just the window or screen they select. Never
// enumerate other windows or request desktop-wide capture as a fallback.
#import <AVFoundation/AVFoundation.h>
#import <CoreImage/CoreImage.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

typedef void (*Reply)(void *, int, const void *, size_t);
typedef void (*RecordStopReply)(void *, int, uint64_t, uint64_t);
enum { Frame, Cancelled, Denied, Unsupported, Ended, Failed };

API_AVAILABLE(macos(14.0))
@interface YonderMeetingScreen : NSObject <SCContentSharingPickerObserver, SCStreamOutput, SCStreamDelegate>
@property(nonatomic, copy) NSString *token;
@property(nonatomic) void *context;
@property(nonatomic) Reply reply;
@property(nonatomic, strong) SCStream *stream;
@property(nonatomic, strong) dispatch_queue_t captureQueue;
@property(nonatomic) NSInteger width;
@property(nonatomic) NSInteger height;
@property(nonatomic) NSTimeInterval lastRequest;
@property(nonatomic, strong) NSData *frame;
@property(nonatomic, strong) NSTimer *timer;
// Disk-backed H.264 MP4 recording (independent of WebView polling / background throttling).
@property(nonatomic, strong) AVAssetWriter *writer;
@property(nonatomic, strong) AVAssetWriterInput *writerInput;
@property(nonatomic, strong) AVAssetWriterInputPixelBufferAdaptor *writerAdaptor;
@property(nonatomic, copy) NSString *recordPath;
@property(nonatomic) BOOL writerStarted;
@property(nonatomic) NSTimeInterval recordStartUptime;
// Visual-change auto keyframe detection (32x18 grayscale MAD).
@property(nonatomic) BOOL autoCapture;
@property(nonatomic) NSTimeInterval lastAutoProbe;
@property(nonatomic) NSTimeInterval lastAutoAt;
@property(nonatomic, strong) NSData *lastAutoThumb;
@property(nonatomic, strong) NSData *autoFrame;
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
    if (self.writer && self.writer.status == AVAssetWriterStatusWriting) {
        [self.writer cancelWriting];
    }
    self.writer = nil;
    self.writerInput = nil;
    self.writerAdaptor = nil;
    self.writerStarted = NO;
    self.recordPath = nil;
    self.autoFrame = nil;
    self.lastAutoThumb = nil;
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
        self.width = config.width;
        self.height = config.height;
        config.pixelFormat = kCVPixelFormatType_32BGRA;
        config.minimumFrameInterval = CMTimeMake(1, 12);
        config.capturesAudio = NO;
        config.queueDepth = 3;
        self.stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:self];
        dispatch_queue_t queue = dispatch_queue_create("yonder.meeting.screen", DISPATCH_QUEUE_SERIAL);
        self.captureQueue = queue;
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

static NSData *grayscaleThumb32x18(CVImageBufferRef image) {
    enum { w = 32, h = 18 };
    CVPixelBufferLockBaseAddress(image, kCVPixelBufferLock_ReadOnly);
    size_t srcW = CVPixelBufferGetWidth(image);
    size_t srcH = CVPixelBufferGetHeight(image);
    size_t bpr = CVPixelBufferGetBytesPerRow(image);
    const uint8_t *base = (const uint8_t *)CVPixelBufferGetBaseAddress(image);
    if (!base || srcW == 0 || srcH == 0) {
        CVPixelBufferUnlockBaseAddress(image, kCVPixelBufferLock_ReadOnly);
        return nil;
    }
    uint8_t out[w * h];
    for (size_t y = 0; y < h; y++) {
        size_t sy = (y * srcH) / h;
        const uint8_t *row = base + sy * bpr;
        for (size_t x = 0; x < w; x++) {
            size_t sx = (x * srcW) / w;
            const uint8_t *px = row + sx * 4; // BGRA
            out[y * w + x] = (uint8_t)((px[0] * 29 + px[1] * 150 + px[2] * 77) >> 8);
        }
    }
    CVPixelBufferUnlockBaseAddress(image, kCVPixelBufferLock_ReadOnly);
    return [NSData dataWithBytes:out length:sizeof(out)];
}

static double thumbMad(NSData *a, NSData *b) {
    if (!a || !b || a.length != b.length || a.length == 0) return 255.0;
    const uint8_t *pa = (const uint8_t *)a.bytes;
    const uint8_t *pb = (const uint8_t *)b.bytes;
    uint64_t sum = 0;
    for (size_t i = 0; i < a.length; i++) {
        int d = (int)pa[i] - (int)pb[i];
        sum += (uint64_t)(d < 0 ? -d : d);
    }
    return (double)sum / (double)a.length;
}

- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    @autoreleasepool {
        if (type != SCStreamOutputTypeScreen || !CMSampleBufferIsValid(sample)) return;
        NSArray *attachments = (__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sample, false);
        NSNumber *status = attachments.firstObject[SCStreamFrameInfoStatus];
        CVImageBufferRef image = CMSampleBufferGetImageBuffer(sample);
        if (!image || !status || status.integerValue != SCFrameStatusComplete) return;

        // Write directly to H.264 MP4 on the capture queue so background throttling never drops frames.
        AVAssetWriter *writer = self.writer;
        AVAssetWriterInput *input = self.writerInput;
        AVAssetWriterInputPixelBufferAdaptor *adaptor = self.writerAdaptor;
        if (writer && input && adaptor && writer.status == AVAssetWriterStatusWriting) {
            CMTime pts = CMSampleBufferGetPresentationTimeStamp(sample);
            if (!self.writerStarted) {
                [writer startSessionAtSourceTime:pts];
                self.writerStarted = YES;
            }
            if (self.writerStarted && input.isReadyForMoreMediaData) {
                [adaptor appendPixelBuffer:image withPresentationTime:pts];
            }
        }

        static CIContext *encoder;
        static CGColorSpaceRef colorSpace;
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            encoder = [CIContext contextWithOptions:nil];
            colorSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        });

        NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
        NSData *newAutoJpeg = nil;
        if (self.autoCapture && now - self.lastAutoProbe >= 1.0) {
            self.lastAutoProbe = now;
            NSData *thumb = grayscaleThumb32x18(image);
            if (thumb && (!self.lastAutoThumb || (thumbMad(thumb, self.lastAutoThumb) > 18.0 && now - self.lastAutoAt >= 5.0))) {
                newAutoJpeg = [encoder JPEGRepresentationOfImage:[CIImage imageWithCVImageBuffer:image]
                                                     colorSpace:colorSpace options:@{}];
                if (newAutoJpeg.length) {
                    self.lastAutoThumb = thumb;
                    self.lastAutoAt = now;
                }
            }
        }

        NSData *jpeg = [encoder JPEGRepresentationOfImage:[CIImage imageWithCVImageBuffer:image]
                                             colorSpace:colorSpace options:@{}];
        if (!jpeg.length && !newAutoJpeg.length) return;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (self.stream != stream) return;
            if (newAutoJpeg.length && self.autoCapture) self.autoFrame = newAutoJpeg;
            if (jpeg.length) {
                self.frame = jpeg;
                [self complete:Frame];
            }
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

bool yonder_screen_record_start(const char *key, const char *path) {
    if (@available(macOS 14.0, *)) {
        YonderMeetingScreen *session = sessions[[NSString stringWithUTF8String:key]];
        if (!session || !session.stream || session.writer || session.width < 2 || session.height < 2) return false;
        NSString *outPath = [NSString stringWithUTF8String:path];
        NSURL *url = [NSURL fileURLWithPath:outPath];
        NSError *error = nil;
        AVAssetWriter *writer = [AVAssetWriter assetWriterWithURL:url fileType:AVFileTypeMPEG4 error:&error];
        if (!writer || error) return false;
        NSDictionary *settings = @{
            AVVideoCodecKey: AVVideoCodecTypeH264,
            AVVideoWidthKey: @(session.width),
            AVVideoHeightKey: @(session.height),
            AVVideoCompressionPropertiesKey: @{
                AVVideoAverageBitRateKey: @(2500000),
                AVVideoMaxKeyFrameIntervalKey: @(24),
            },
        };
        AVAssetWriterInput *input = [AVAssetWriterInput assetWriterInputWithMediaType:AVMediaTypeVideo outputSettings:settings];
        input.expectsMediaDataInRealTime = YES;
        NSDictionary *srcAttrs = @{
            (NSString *)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_32BGRA),
            (NSString *)kCVPixelBufferWidthKey: @(session.width),
            (NSString *)kCVPixelBufferHeightKey: @(session.height),
        };
        AVAssetWriterInputPixelBufferAdaptor *adaptor =
            [AVAssetWriterInputPixelBufferAdaptor assetWriterInputPixelBufferAdaptorWithAssetWriterInput:input
                                                                             sourcePixelBufferAttributes:srcAttrs];
        if (![writer canAddInput:input]) return false;
        [writer addInput:input];
        if (![writer startWriting]) return false;
        session.recordPath = outPath;
        session.recordStartUptime = NSProcessInfo.processInfo.systemUptime;
        session.writerStarted = NO;
        session.writerInput = input;
        session.writerAdaptor = adaptor;
        session.writer = writer;
        return true;
    }
    return false;
}

void yonder_screen_record_stop(const char *key, void *context, RecordStopReply reply) {
    if (@available(macOS 14.0, *)) {
        YonderMeetingScreen *session = sessions[[NSString stringWithUTF8String:key]];
        if (!session || !session.writer) {
            reply(context, Failed, 0, 0);
            return;
        }
        dispatch_queue_t q = session.captureQueue ?: dispatch_get_main_queue();
        dispatch_async(q, ^{
            AVAssetWriter *writer = session.writer;
            AVAssetWriterInput *input = session.writerInput;
            NSString *path = session.recordPath;
            BOOL started = session.writerStarted;
            uint64_t durationMs = (uint64_t)llround(MAX(0.001, NSProcessInfo.processInfo.systemUptime - session.recordStartUptime) * 1000.0);
            session.writer = nil;
            session.writerInput = nil;
            session.writerAdaptor = nil;
            session.writerStarted = NO;
            session.recordPath = nil;
            if (!started || writer.status != AVAssetWriterStatusWriting) {
                [writer cancelWriting];
                reply(context, Failed, 0, 0);
                return;
            }
            [input markAsFinished];
            [writer finishWritingWithCompletionHandler:^{
                if (writer.status != AVAssetWriterStatusCompleted || !path) {
                    reply(context, Failed, 0, 0);
                    return;
                }
                NSDictionary *attrs = [NSFileManager.defaultManager attributesOfItemAtPath:path error:nil];
                uint64_t bytes = [attrs[NSFileSize] unsignedLongLongValue];
                reply(context, bytes > 0 ? Frame : Failed, durationMs, bytes);
            }];
        });
        return;
    }
    reply(context, Unsupported, 0, 0);
}

bool yonder_screen_set_auto_capture(const char *key, bool enabled) {
    if (@available(macOS 14.0, *)) {
        YonderMeetingScreen *session = sessions[[NSString stringWithUTF8String:key]];
        if (!session.stream || !session.captureQueue) return false;
        dispatch_sync(session.captureQueue, ^{
            session.autoCapture = enabled;
            if (!enabled) session.lastAutoThumb = nil;
        });
        if (!enabled) session.autoFrame = nil;
        return true;
    }
    return false;
}

void yonder_screen_auto_frame(const char *key, void *context, Reply reply) {
    if (@available(macOS 14.0, *)) {
        YonderMeetingScreen *session = sessions[[NSString stringWithUTF8String:key]];
        if (session) {
            session.lastRequest = NSProcessInfo.processInfo.systemUptime;
            NSData *bytes = session.autoFrame;
            session.autoFrame = nil;
            reply(context, Frame, bytes.bytes, bytes.length);
            return;
        }
    }
    reply(context, Frame, NULL, 0);
}
