#import "AppleResourceAttachment.h"
#import "AppleWriteConfirm.h"
#import "MacConnectorEvents.h"
#include <cmath>

static NSString *const Music = @"com.apple.Music";

extern "C" int32_t yonder_apple_music_status(bool prompt, bool start) {
    @autoreleasepool { return YonderAutomationStatus(Music, prompt, start); }
}

static NSDictionary *nowPlaying(OSStatus *status) {
    NSAppleEventDescriptor *track = YonderEventRead(Music, nil, 'pTrk', status);
    if (!track) return nil;
    NSString *song = YonderEventRead(Music, track, pName, status).stringValue;
    if (!song.length) return nil;
    NSString *persistentID = YonderEventRead(Music, track, 'pPIS', status).stringValue;
    if (!persistentID.length) return nil;
    NSString *artist = YonderEventRead(Music, track, 'pArt', status).stringValue;
    if (*status != noErr) return nil;
    NSAppleEventDescriptor *durationValue = YonderEventRead(Music, track, 'pDur', status);
    if (!durationValue) return nil;
    NSAppleEventDescriptor *positionValue = YonderEventRead(Music, nil, 'pPos', status);
    if (!positionValue) return nil;
    NSAppleEventDescriptor *stateValue = YonderEventRead(Music, nil, 'pPlS', status);
    if (!stateValue) return nil;
    double duration = durationValue.doubleValue;
    double position = positionValue.doubleValue;
    DescType state = stateValue.enumCodeValue;
    if (!std::isfinite(position) || !std::isfinite(duration) || position < 0 || duration < 0) return nil;
    NSData *idBytes = [persistentID dataUsingEncoding:NSUTF8StringEncoding];
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(idBytes.bytes, (CC_LONG)idBytes.length, hash);
    NSString *name = state == 'kPSP' ? @"playing" : state == 'kPSp' ? @"paused" : state == 'kPSS' ? @"stopped" : @"other";
    return @{
        @"title": YonderText(song, 200), @"artist": YonderText(artist, 200), @"state": name,
        @"durationSeconds": @(duration), @"positionSeconds": @(position), @"version": YonderHashHex(hash),
    };
}

extern "C" void yonder_apple_music_read(void *context, YonderAppleReply reply) {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        if (yonder_apple_music_status(false, false) != AppleGranted) {
            reply(context, ApplePermissionDenied, nullptr, 0); return;
        }
        OSStatus status = noErr;
        NSDictionary *track = nowPlaying(&status);
        if (!track) { reply(context, status == noErr ? AppleNotFound : YonderAutomationError(status), nullptr, 0); return; }
        YonderReplyJSON(context, reply, @{@"kind": @"apple_music_read", @"track": track});
    });
}

extern "C" void yonder_apple_music_write(const char *, const char *input, void *context,
        YonderAppleWriteAllowed allowed, YonderAppleReply reply) {
    NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
        [NSData dataWithBytes:input length:strlen(input)] options:0 error:nil];
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        if (!allowed(context) || yonder_apple_music_status(false, false) != AppleGranted) {
            reply(context, ApplePermissionDenied, nullptr, 0); return;
        }
        OSStatus status = noErr;
        NSDictionary *track = nowPlaying(&status);
        if (!track || ![track[@"version"] isEqual:args[@"expectedHash"]]) {
            reply(context, AppleConflict, nullptr, 0); return;
        }
        NSString *action = args[@"action"];
        const BOOL seek = [action isEqualToString:@"seek"];
        double time = [args[@"seconds"] doubleValue];
        if (seek && time > [track[@"durationSeconds"] doubleValue]) {
            reply(context, AppleInvalidInput, nullptr, 0); return;
        }
        BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
        NSString *title = seek ? (chinese ? @"跳转音乐播放位置" : @"Seek in Music") :
            ([action isEqual:@"play"] ? (chinese ? @"播放音乐" : @"Play in Music") : (chinese ? @"暂停音乐" : @"Pause Music"));
        NSString *preview = [NSString stringWithFormat:@"%@ — %@", track[@"title"], track[@"artist"]];
        if (seek) preview = [preview stringByAppendingFormat:chinese ? @"\n跳到 %.0f 秒" : @"\nJump to %.0f seconds", time];
        if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
        YonderConfirmWrite(title, preview, ^(BOOL confirmed) {
            if (!confirmed || !allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
                OSStatus outcome = noErr;
                NSDictionary *current = nowPlaying(&outcome);
                if (![current[@"version"] isEqual:args[@"expectedHash"]]) {
                    reply(context, AppleConflict, nullptr, 0); return;
                }
                if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
                if (seek) {
                    YonderEventSend(Music, kAECoreSuite, kAESetData, @{
                        @(keyDirectObject): YonderEventProperty(nil, 'pPos'),
                        @(keyAEData): [NSAppleEventDescriptor descriptorWithDouble:time],
                    }, &outcome);
                } else {
                    YonderEventSend(Music, 'hook', [action isEqual:@"play"] ? 'Play' : 'Paus', @{}, &outcome);
                }
                if (outcome != noErr) { reply(context, YonderAutomationError(outcome), nullptr, 0); return; }
                YonderReplyJSON(context, reply, @{@"kind": @"apple_music_playback", @"action": action});
            });
        });
    });
}
