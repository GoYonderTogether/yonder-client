#import "AppleResourceAttachment.h"
#import "AppleWriteConfirm.h"
#import <MediaPlayer/MediaPlayer.h>
#include <cmath>

extern "C" int32_t yonder_apple_music_status(bool, bool) {
    switch ([MPMediaLibrary authorizationStatus]) {
        case MPMediaLibraryAuthorizationStatusNotDetermined: return AppleUndetermined;
        case MPMediaLibraryAuthorizationStatusDenied: return AppleDenied;
        case MPMediaLibraryAuthorizationStatusRestricted: return AppleRestricted;
        case MPMediaLibraryAuthorizationStatusAuthorized: return AppleGranted;
    }
    return AppleUnsupported;
}

extern "C" void yonder_ios_music_request(void *context, YonderApplePermissionReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
        [MPMediaLibrary requestAuthorization:^(MPMediaLibraryAuthorizationStatus) {
            reply(context, yonder_apple_music_status(false, false));
        }];
    });
}

static NSDictionary *nowPlaying(MPMusicPlayerController *player) {
    MPMediaItem *item = player.nowPlayingItem;
    if (!item || item.title.length == 0) return nil;
    NSString *identity = item.playbackStoreID.length ? item.playbackStoreID :
        item.persistentID ? [@(item.persistentID) stringValue] : nil;
    if (!identity.length) return nil;
    double duration = item.playbackDuration;
    double position = player.currentPlaybackTime;
    if (!std::isfinite(duration) || !std::isfinite(position) || duration < 0 || position < 0) return nil;
    NSData *idBytes = [identity dataUsingEncoding:NSUTF8StringEncoding];
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(idBytes.bytes, (CC_LONG)idBytes.length, hash);
    NSString *state = @"other";
    switch (player.playbackState) {
        case MPMusicPlaybackStatePlaying: state = @"playing"; break;
        case MPMusicPlaybackStatePaused: state = @"paused"; break;
        case MPMusicPlaybackStateStopped: state = @"stopped"; break;
        default: break;
    }
    return @{@"title": YonderText(item.title, 200), @"artist": YonderText(item.artist, 200),
             @"state": state, @"durationSeconds": @(duration), @"positionSeconds": @(position),
             @"version": YonderHashHex(hash)};
}

extern "C" void yonder_apple_music_read(void *context, YonderAppleReply reply) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (yonder_apple_music_status(false, false) != AppleGranted) {
            reply(context, ApplePermissionDenied, nullptr, 0); return;
        }
        NSDictionary *track = nowPlaying(MPMusicPlayerController.systemMusicPlayer);
        if (!track) { reply(context, AppleNotFound, nullptr, 0); return; }
        YonderReplyJSON(context, reply, @{@"kind": @"apple_music_read", @"track": track});
    });
}

extern "C" void yonder_apple_music_write(const char *, const char *input, void *context,
        YonderAppleWriteAllowed allowed, YonderAppleReply reply) {
    NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
        [NSData dataWithBytes:input length:strlen(input)] options:0 error:nil];
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!allowed(context) || yonder_apple_music_status(false, false) != AppleGranted) {
            reply(context, ApplePermissionDenied, nullptr, 0); return;
        }
        MPMusicPlayerController *player = MPMusicPlayerController.systemMusicPlayer;
        NSDictionary *track = nowPlaying(player);
        if (![track[@"version"] isEqual:args[@"expectedHash"]]) {
            reply(context, AppleConflict, nullptr, 0); return;
        }
        NSString *action = args[@"action"];
        BOOL seek = [action isEqual:@"seek"];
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
            if (yonder_apple_music_status(false, false) != AppleGranted) {
                reply(context, ApplePermissionDenied, nullptr, 0); return;
            }
            if (![nowPlaying(player)[@"version"] isEqual:args[@"expectedHash"]]) {
                reply(context, AppleConflict, nullptr, 0); return;
            }
            if (!allowed(context)) { reply(context, AppleCancelled, nullptr, 0); return; }
            if (seek) player.currentPlaybackTime = time;
            else if ([action isEqual:@"play"]) [player play];
            else [player pause];
            YonderReplyJSON(context, reply, @{@"kind": @"apple_music_playback", @"action": action});
        });
    });
}
