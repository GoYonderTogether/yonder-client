#import <AVFoundation/AVFoundation.h>
#import <AudioToolbox/AudioToolbox.h>
#import <UIKit/UIKit.h>

extern "C" void yonder_ios_prepare_chat_microphone(void *context, void (*complete)(void *)) {
    void (^respond)(BOOL) = ^(BOOL granted) {
        (void)granted;
        complete(context);
    };
    if (@available(iOS 17.0, *)) {
        [AVAudioApplication requestRecordPermissionWithCompletionHandler:respond];
    } else {
        [AVAudioSession.sharedInstance requestRecordPermission:respond];
    }
}

// The session normally silences feedback during recording. Restore it as soon as the finger lifts.
extern "C" void yonder_ios_chat_haptics(bool active) {
    static BOOL changed = NO;
    AVAudioSession *session = AVAudioSession.sharedInstance;
    if (active && !session.allowHapticsAndSystemSoundsDuringRecording) {
        changed = [session setAllowHapticsAndSystemSoundsDuringRecording:YES error:nil];
    } else if (!active && changed) {
        [session setAllowHapticsAndSystemSoundsDuringRecording:NO error:nil];
        changed = NO;
    }
}

// The app only asks for permission before a hold. The queue and its short, in-memory
// buffer exist from the deliberate press until release, cancellation or interruption.
@interface YonderChatCapture : NSObject {
@public
    UInt32 sessionID;
    AudioQueueRef input;
    NSMutableData *pending;
    BOOL stopping;
    BOOL failed;
    BOOL activated;
    NSTimer *watchdog;
    AVAudioSessionCategory previousCategory;
    AVAudioSessionMode previousMode;
    AVAudioSessionCategoryOptions previousOptions;
}
- (BOOL)start;
- (BOOL)stop;
- (void)interrupt:(NSNotification *)notification;
@end

// The session is owned by the main queue. Only the audio callback needs the lock.
static YonderChatCapture *currentChatCapture;
static void receiveChatPCM(void *context, AudioQueueRef queue, AudioQueueBufferRef buffer,
                           const AudioTimeStamp *, UInt32, const AudioStreamPacketDescription *) {
    YonderChatCapture *capture = (__bridge YonderChatCapture *)context;
    @synchronized (capture) {
        UInt32 count = buffer->mAudioDataByteSize;
        if (count % 2 || count + capture->pending.length > 3 * 32000) capture->failed = YES;
        if (count && !capture->failed) [capture->pending appendBytes:buffer->mAudioData length:count];
        buffer->mAudioDataByteSize = 0;
        if (!capture->stopping && !capture->failed && AudioQueueEnqueueBuffer(queue, buffer, 0, nullptr))
            capture->failed = YES;
    }
}

@implementation YonderChatCapture
- (BOOL)start {
    AVAudioSession *session = AVAudioSession.sharedInstance;
    previousCategory = session.category;
    previousMode = session.mode;
    previousOptions = session.categoryOptions;
    if (![session setCategory:AVAudioSessionCategoryPlayAndRecord mode:AVAudioSessionModeDefault
                      options:AVAudioSessionCategoryOptionDefaultToSpeaker | AVAudioSessionCategoryOptionAllowBluetoothHFP
                        error:nil]) return NO;
    activated = [session setActive:YES error:nil];
    if (!activated) return NO;

    // Core Audio converts the current input route to 16 kHz mono signed little-endian PCM.
    AudioStreamBasicDescription format = {16000, kAudioFormatLinearPCM,
        kLinearPCMFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked, 2, 1, 2, 1, 16, 0};
    pending = [NSMutableData data];
    if (AudioQueueNewInput(&format, receiveChatPCM, (__bridge void *)self,
                           nullptr, nullptr, 0, &input)) return NO;
    for (int i = 0; i < 4; i++) {
        AudioQueueBufferRef buffer = nullptr;
        if (AudioQueueAllocateBuffer(input, 640, &buffer) || AudioQueueEnqueueBuffer(input, buffer, 0, nullptr))
            return NO;
    }
    if (AudioQueueStart(input, nullptr)) return NO;
    for (NSString *name in @[UIApplicationWillResignActiveNotification, AVAudioSessionInterruptionNotification,
                              AVAudioSessionMediaServicesWereLostNotification]) {
        [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(interrupt:) name:name object:nil];
    }
    // A WebView crash or reload must not leave a native recorder behind.
    watchdog = [NSTimer timerWithTimeInterval:3 repeats:NO block:^(NSTimer *) {
        [self interrupt:nil];
    }];
    [NSRunLoop.mainRunLoop addTimer:watchdog forMode:NSRunLoopCommonModes];
    return YES;
}

- (void)interrupt:(NSNotification *)notification {
    if (!NSThread.isMainThread) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self interrupt:nil]; });
        return;
    }
    YonderChatCapture *capture = currentChatCapture;
    if (self != capture) return;
    currentChatCapture = nil;
    [capture stop];
}

- (BOOL)stop {
    [NSNotificationCenter.defaultCenter removeObserver:self];
    [watchdog invalidate];
    watchdog = nil;
    if (input) {
        @synchronized (self) { stopping = YES; }
        // Stop synchronously, without holding the callback lock. Pending callbacks
        // can still supply the last, short buffer before the queue is disposed.
        OSStatus status = AudioQueueStop(input, true);
        OSStatus disposed = AudioQueueDispose(input, true);
        input = nullptr;
        if (status || disposed) failed = YES;
    }
    AVAudioSession *session = AVAudioSession.sharedInstance;
    if ([session.category isEqualToString:AVAudioSessionCategoryPlayAndRecord]) {
        if (activated) [session setActive:NO withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation error:nil];
        [session setCategory:previousCategory mode:previousMode options:previousOptions error:nil];
    }
    return !failed;
}
@end

// Every call runs on the main queue. A stale gesture can never drain or stop a new one.
extern "C" int yonder_ios_chat_pcm(UInt32 sessionID, UInt32 action, void *context,
                                    void (*copy)(void *, const void *, size_t)) {
    YonderChatCapture *capture = currentChatCapture;
    if (action == 0) {
        if (capture || UIApplication.sharedApplication.applicationState != UIApplicationStateActive) return 1;
        if (@available(iOS 17.0, *)) {
            if (AVAudioApplication.sharedInstance.recordPermission != AVAudioApplicationRecordPermissionGranted) return 2;
        } else if (AVAudioSession.sharedInstance.recordPermission != AVAudioSessionRecordPermissionGranted) return 2;
        capture = [YonderChatCapture new];
        capture->sessionID = sessionID;
        if (![capture start]) {
            [capture stop];
            return 3;
        }
        currentChatCapture = capture;
        return 0;
    }
    if (!capture || capture->sessionID != sessionID) return 1;
    if (action == 1) {
        capture->watchdog.fireDate = [NSDate dateWithTimeIntervalSinceNow:3];
    } else {
        currentChatCapture = nil;
        // Ask Core Audio for pending converter output before the synchronous stop.
        // Some PCM routes have no converter to flush. Stop still drains their callbacks.
        if (action == 2) AudioQueueFlush(capture->input);
        if (![capture stop]) return 1;
        if (action == 3) return 0;
    }
    @synchronized (capture) {
        if (capture->failed) return 1;
        if (capture->pending.length) {
            copy(context, capture->pending.bytes, capture->pending.length);
            capture->pending.length = 0;
        }
    }
    return 0;
}
