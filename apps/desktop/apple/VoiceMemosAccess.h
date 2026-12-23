#pragma once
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
    if (!url.isFileURL) return false;
    NSString *chosen = url.URLByStandardizingPath.path;
    NSURL *recordings = YonderVoiceMemosFolder();
    NSString *recordingsPath = recordings.URLByStandardizingPath.path;
    NSString *containerPath = recordings.URLByDeletingLastPathComponent.URLByStandardizingPath.path;
    return [chosen isEqualToString:recordingsPath] || [chosen isEqualToString:containerPath];
}

class VoiceMemosAccess {
    NSURL *scopedFolder = nil;

public:
    NSURL *const url = YonderVoiceMemosFolder();

    VoiceMemosAccess() {
        // Keep using any grant saved by older versions. Otherwise macOS decides access on open.
        NSData *bookmark = [NSUserDefaults.standardUserDefaults dataForKey:VoiceMemosBookmarkKey];
        if (!bookmark) return;
        BOOL stale = NO;
        NSURL *folder = [NSURL URLByResolvingBookmarkData:bookmark
            options:NSURLBookmarkResolutionWithSecurityScope | NSURLBookmarkResolutionWithoutUI |
                    NSURLBookmarkResolutionWithoutMounting
            relativeToURL:nil bookmarkDataIsStale:&stale error:nil];
        if (!stale && IsVoiceMemosFolder(folder) && [folder startAccessingSecurityScopedResource]) scopedFolder = folder;
    }

    ~VoiceMemosAccess() { [scopedFolder stopAccessingSecurityScopedResource]; }
    VoiceMemosAccess(const VoiceMemosAccess &) = delete;
    VoiceMemosAccess &operator=(const VoiceMemosAccess &) = delete;
};
