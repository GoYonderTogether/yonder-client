#import <AVFoundation/AVFoundation.h>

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
