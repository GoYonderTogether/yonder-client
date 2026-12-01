#pragma once
#import <AppKit/AppKit.h>
#import "AppleResourceBridge.h"

static NSString * const VoiceMemosBookmarkKey = @"voiceMemosRecordingsBookmark";

static NSURL *YonderVoiceMemosFolder() {
#ifdef YONDER_VOICE_MEMOS_FIXTURE
    extern NSURL *YonderFixtureRecordingsFolder();
    return YonderFixtureRecordingsFolder();
#else
    NSString *path = [NSHomeDirectory() stringByAppendingPathComponent:
        @"Library/Group Containers/group.com.apple.VoiceMemos.shared/Recordings"];
    return [NSURL fileURLWithPath:path isDirectory:YES];
#endif
}

static bool IsVoiceMemosFolder(NSURL *url) {
    return url.isFileURL &&
        [url.URLByStandardizingPath.path isEqualToString:YonderVoiceMemosFolder().URLByStandardizingPath.path];
}

class VoiceMemosAccess {
public:
    NSURL *url = nil;

    VoiceMemosAccess() {
        NSData *bookmark = [NSUserDefaults.standardUserDefaults dataForKey:VoiceMemosBookmarkKey];
        if (!bookmark) return;
        BOOL stale = NO;
        NSURL *folder = [NSURL URLByResolvingBookmarkData:bookmark
            options:NSURLBookmarkResolutionWithSecurityScope | NSURLBookmarkResolutionWithoutUI |
                    NSURLBookmarkResolutionWithoutMounting
            relativeToURL:nil bookmarkDataIsStale:&stale error:nil];
        if (!stale && IsVoiceMemosFolder(folder) && [folder startAccessingSecurityScopedResource]) url = folder;
    }

    ~VoiceMemosAccess() { [url stopAccessingSecurityScopedResource]; }
    VoiceMemosAccess(const VoiceMemosAccess &) = delete;
    VoiceMemosAccess &operator=(const VoiceMemosAccess &) = delete;
};
