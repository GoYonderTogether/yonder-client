#import "AppleMusicLibrary.h"
#if TARGET_OS_OSX
#import "MacConnectorEvents.h"

static NSString *const musicBundle = @"com.apple.Music";

static bool authorized() {
    return YonderAutomationStatus(musicBundle, false, false) == AppleGranted;
}

static NSAppleEventDescriptor *libraryPlaylist() {
    return YonderEventObject('cLiP', formAbsolutePosition, [NSAppleEventDescriptor descriptorWithInt32:1], nil);
}

// Match the persistent ID, never the mutable playlist position or display name.
static NSAppleEventDescriptor *resolveSong(NSString *identifier, OSStatus *status) {
    NSAppleEventDescriptor *examined = [NSAppleEventDescriptor descriptorWithDescriptorType:typeObjectBeingExamined
        bytes:nullptr length:0];
    NSAppleEventDescriptor *test = [NSAppleEventDescriptor recordDescriptor];
    [test setDescriptor:YonderEventProperty(examined, 'pPIS') forKeyword:keyAEObject1];
    [test setDescriptor:[NSAppleEventDescriptor descriptorWithEnumCode:kAEEquals] forKeyword:keyAECompOperator];
    [test setDescriptor:[NSAppleEventDescriptor descriptorWithString:identifier] forKeyword:keyAEObject2];
    NSAppleEventDescriptor *selector = YonderEventObject('cTrk', formTest,
        [test coerceToDescriptorType:typeCompDescriptor], libraryPlaylist());
    if (!selector) { *status = errAECoercionFail; return nil; }
    NSAppleEventDescriptor *matches = YonderEventSend(musicBundle, kAECoreSuite, kAEGetData,
        @{@(keyDirectObject): selector}, status);
    return matches.numberOfItems == 1 ? [matches descriptorAtIndex:1] : nil;
}

static int32_t failure(OSStatus status) {
    return status == noErr ? AppleReadFailed : YonderAutomationError(status);
}

// A resolved track object can remain valid after Music advances. Check the player
// again before returning its ID or dispatching a relative command.
static int32_t checkCurrent(NSString *expected) {
    OSStatus status = noErr;
    NSAppleEventDescriptor *current = YonderEventRead(musicBundle, nil, 'pTrk', &status);
    if (!current) return status == noErr ? AppleConflict : failure(status);
    NSString *actual = YonderEventRead(musicBundle, current, 'pPIS', &status).stringValue;
    if (!actual.length) return failure(status);
    return [actual isEqual:expected] ? AppleOK : AppleConflict;
}
#else
#import <MediaPlayer/MediaPlayer.h>

static bool authorized() {
    return MPMediaLibrary.authorizationStatus == MPMediaLibraryAuthorizationStatusAuthorized;
}

static NSArray<MPMediaItem *> *songs(NSString *property, id value, MPMediaPredicateComparison comparison) {
    MPMediaQuery *query = MPMediaQuery.songsQuery;
    [query addFilterPredicate:[MPMediaPropertyPredicate predicateWithValue:@NO forProperty:MPMediaItemPropertyIsCloudItem]];
    [query addFilterPredicate:[MPMediaPropertyPredicate predicateWithValue:value forProperty:property
        comparisonType:comparison]];
    return query.items;
}
#endif

int32_t YonderLibrarySearch(NSString *title, NSUInteger offset, NSUInteger limit,
                            MusicLibraryGrant grant, NSDictionary **page) {
    if (!page) return AppleInvalidInput;
    *page = nil;
    if (![title isKindOfClass:NSString.class] || title.length > 200 || !limit || limit > 50) return AppleInvalidInput;
    NSString *term = [title stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!term.length) return AppleInvalidInput;
    if (!grant || !grant(MusicLibraryUse::Search, nil) || !authorized()) return ApplePermissionDenied;
#if TARGET_OS_OSX
    OSStatus status = noErr;
    NSAppleEventDescriptor *matches = YonderEventSend(musicBundle, 'hook', 'Srch', @{
        @(keyDirectObject): libraryPlaylist(), @(DescType('pTrm')): [NSAppleEventDescriptor descriptorWithString:term],
        @(DescType('pAre')): [NSAppleEventDescriptor descriptorWithEnumCode:'kSrS'],
    }, &status);
    if (!matches || matches.descriptorType != typeAEList) return failure(status);
    NSUInteger total = matches.numberOfItems;
#else
    NSArray<MPMediaItem *> *matches = songs(MPMediaItemPropertyTitle, term, MPMediaPredicateComparisonContains);
    if (!matches) return AppleReadFailed;
    NSUInteger total = matches.count;
#endif
    NSMutableArray *tracks = [NSMutableArray array];
    offset = MIN(offset, total);
    NSUInteger end = offset + MIN(limit, total - offset);
    for (NSUInteger index = offset; index < end; ++index) {
        if (!grant(MusicLibraryUse::Search, nil)) return ApplePermissionDenied;
#if TARGET_OS_OSX
        NSAppleEventDescriptor *item = [matches descriptorAtIndex:index + 1];
        if (!item) return AppleReadFailed;
        NSAppleEventDescriptor *kind = YonderEventRead(musicBundle, item, 'pMdK', &status);
        if (!kind) return failure(status);
        if (kind.enumCodeValue != 'kMdS') continue;
        NSString *identifier = YonderEventRead(musicBundle, item, 'pPIS', &status).stringValue;
        if (!identifier.length) return failure(status);
        NSString *name = YonderEventRead(musicBundle, item, pName, &status).stringValue;
        if (!name.length) return failure(status);
        NSString *artist = YonderEventRead(musicBundle, item, 'pArt', &status).stringValue;
        if (status != noErr) return failure(status);
#else
        MPMediaItem *item = matches[index];
        if (!item.persistentID || item.cloudItem || !item.title.length) continue;
        NSString *identifier = @(item.persistentID).stringValue;
        NSString *name = item.title;
        NSString *artist = item.artist;
#endif
        [tracks addObject:@{@"id": identifier, @"title": YonderText(name, 200), @"artist": YonderText(artist, 200)}];
    }
    if (!grant(MusicLibraryUse::Search, nil) || !authorized()) return ApplePermissionDenied;
    *page = @{@"tracks": tracks, @"more": @(end < total), @"nextOffset": @(end)};
    return AppleOK;
}

int32_t YonderLibraryCurrentID(MusicLibraryGrant grant, NSString **trackID) {
    if (!trackID) return AppleInvalidInput;
    *trackID = nil;
    if (!grant || !grant(MusicLibraryUse::CurrentID, nil) || !authorized()) return ApplePermissionDenied;
#if TARGET_OS_OSX
    OSStatus status = noErr;
    NSAppleEventDescriptor *track = YonderEventRead(musicBundle, nil, 'pTrk', &status);
    if (!track) return status == noErr ? AppleNotFound : failure(status);
    NSAppleEventDescriptor *kind = YonderEventRead(musicBundle, track, 'pMdK', &status);
    if (!kind) return failure(status);
    if (kind.enumCodeValue != 'kMdS') return AppleUnsupportedFormat;
    NSString *identifier = YonderEventRead(musicBundle, track, 'pPIS', &status).stringValue;
    if (!identifier.length) return failure(status);
    if (!grant(MusicLibraryUse::CurrentID, nil) || !authorized()) return ApplePermissionDenied;
    int32_t verified = checkCurrent(identifier);
    if (verified != AppleOK) return verified;
#else
    if (!NSThread.isMainThread) return AppleInvalidInput;
    MPMediaItem *current = MPMusicPlayerController.systemMusicPlayer.nowPlayingItem;
    if (!current.persistentID || !(current.mediaType & MPMediaTypeMusic)) return AppleNotFound;
    NSString *identifier = @(current.persistentID).stringValue;
#endif
    if (!grant(MusicLibraryUse::CurrentID, nil) || !authorized()) return ApplePermissionDenied;
    *trackID = identifier;
    return AppleOK;
}

int32_t YonderLibraryPlayback(MusicLibraryUse use, NSString *trackID, MusicLibraryGrant grant) {
    if (use != MusicLibraryUse::PlaySong && use != MusicLibraryUse::Next && use != MusicLibraryUse::Previous)
        return AppleInvalidInput;
    if (![trackID isKindOfClass:NSString.class] || !trackID.length || trackID.length > 64) return AppleInvalidInput;
    if (!grant || !grant(use, trackID) || !authorized()) return ApplePermissionDenied;
    const bool select = use == MusicLibraryUse::PlaySong;
#if TARGET_OS_OSX
    OSStatus status = noErr;
    NSAppleEventDescriptor *track = select ? resolveSong(trackID, &status) :
        YonderEventRead(musicBundle, nil, 'pTrk', &status);
    if (!track) return status == noErr ? AppleNotFound : failure(status);
    NSAppleEventDescriptor *kind = YonderEventRead(musicBundle, track, 'pMdK', &status);
    if (!kind) return failure(status);
    if (kind.enumCodeValue != 'kMdS') return AppleUnsupportedFormat;
    NSString *actual = YonderEventRead(musicBundle, track, 'pPIS', &status).stringValue;
    if (!actual) return failure(status);
    if (![actual isEqualToString:trackID]) return AppleConflict;
    if (!select) {
        if (!grant(use, trackID) || !authorized()) return ApplePermissionDenied;
        int32_t verified = checkCurrent(trackID);
        if (verified != AppleOK) return verified;
    }
    if (!grant(use, trackID) || !authorized()) return ApplePermissionDenied;
    AEEventID action = select ? 'Play' : use == MusicLibraryUse::Next ? 'Next' : 'Prev';
    YonderEventSend(musicBundle, 'hook', action, select ? @{@(keyDirectObject): track} : @{}, &status);
    if (status != noErr) return failure(status);
#else
    if (!NSThread.isMainThread) return AppleInvalidInput;
    const char *digits = trackID.UTF8String;
    if (!digits) return AppleInvalidInput;
    errno = 0;
    uint64_t identifier = strtoull(digits, nullptr, 10);
    if (errno || !identifier || ![@(identifier).stringValue isEqualToString:trackID]) return AppleInvalidInput;
    MPMusicPlayerController *player = MPMusicPlayerController.systemMusicPlayer;
    if (select) {
        NSArray<MPMediaItem *> *items = songs(MPMediaItemPropertyPersistentID, @(identifier), MPMediaPredicateComparisonEqualTo);
        if (!items) return AppleReadFailed;
        if (items.count != 1 || items.firstObject.persistentID != identifier || items.firstObject.cloudItem)
            return AppleNotFound;
        if (!grant(use, trackID) || !authorized()) return ApplePermissionDenied;
        [player setQueueWithItemCollection:[MPMediaItemCollection collectionWithItems:items]];
        if (!grant(use, trackID) || !authorized()) return ApplePermissionDenied;
        [player play];
    } else {
        MPMediaItem *current = player.nowPlayingItem;
        if (current.persistentID != identifier) return AppleConflict;
        if (!(current.mediaType & MPMediaTypeMusic)) return AppleUnsupportedFormat;
        if (!grant(use, trackID) || !authorized()) return ApplePermissionDenied;
        if (use == MusicLibraryUse::Next) [player skipToNextItem];
        else [player skipToPreviousItem];
    }
#endif
    return AppleOK;
}

#import "AppleWriteConfirm.h"

static bool validPageNumber(id number, NSUInteger min, NSUInteger max) {
    return [number isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)number) != CFBooleanGetTypeID()
        && [number doubleValue] >= min && [number doubleValue] <= max
        && [number doubleValue] == [number unsignedIntegerValue];
}

static bool validMusicText(id value, NSUInteger max) {
    if (![value isKindOfClass:NSString.class] || [value length] > max ||
        ![value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length) return false;
    NSMutableCharacterSet *unsafe = [NSCharacterSet.controlCharacterSet mutableCopy];
    [unsafe formUnionWithCharacterSet:NSCharacterSet.newlineCharacterSet];
    return [value rangeOfCharacterFromSet:unsafe].location == NSNotFound;
}

extern "C" void yonder_apple_music_library(const char *name, const char *input, void *context,
                                          YonderAppleWriteAllowed allowed, YonderAppleReply reply) {
    @autoreleasepool {
        using Use = MusicLibraryUse;
        NSString *kind = name ? [NSString stringWithUTF8String:name] : nil;
        NSData *data = input ? [NSData dataWithBytes:input length:strlen(input)] : nil;
        NSDictionary *args = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
        if (![args isKindOfClass:NSDictionary.class]) return reply(context, AppleInvalidInput, nullptr, 0);
        BOOL zh = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
        NSString *title = args[@"title"], *identifier = args[@"id"], *action = args[@"action"];
        NSNumber *offset = args[@"offset"] ?: @0, *limit = args[@"limit"] ?: @20;
        Use use;
        NSString *prompt, *detail;
        if ([kind isEqual:@"apple_music_library_search"] && validMusicText(title, 200)
            && args.count == 1u + !!args[@"offset"] + !!args[@"limit"]
            && validPageNumber(offset, 0, 5000) && validPageNumber(limit, 1, 50)) {
            use = Use::Search;
            prompt = zh ? @"搜索本机音乐资料库？" : @"Search this device’s music library?";
            detail = [NSString stringWithFormat:zh ? @"将歌名、歌手和编号返回对话。起点 %@，最多 %@ 首。\n搜索词：%@"
                : @"Return titles, artists and IDs to the chat. Offset %@, up to %@ songs.\nSearch text: %@",
                offset, limit, title];
        } else if ([kind isEqual:@"apple_music_library_current"] && !args.count) {
            use = Use::CurrentID;
            prompt = zh ? @"读取本机当前曲目？" : @"Read this device’s current track?";
            detail = zh ? @"将当前曲目编号返回对话。" : @"Return the current track ID to the chat.";
        } else if ([kind isEqual:@"apple_music_library_play"] && args.count == 2 && validMusicText(identifier, 64)
                   && [identifier rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:
                       @"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_"].invertedSet].location == NSNotFound
                   && [@[@"play", @"next", @"previous"] containsObject:action]) {
            use = [action isEqual:@"play"] ? Use::PlaySong : [action isEqual:@"next"] ? Use::Next : Use::Previous;
            if (use == Use::PlaySong) {
                prompt = zh ? @"在本机点播？可能替换播放队列" : @"Play on this device? This may replace the queue";
            } else if (use == Use::Next) {
                prompt = zh ? @"本机切到下一首？" : @"Skip to the next track on this device?";
            } else {
                prompt = zh ? @"本机切到上一首？" : @"Go to the previous track on this device?";
            }
            detail = [NSString stringWithFormat:use == Use::PlaySong ? (zh ? @"目标曲目编号：%@" : @"Target track ID: %@")
                : (zh ? @"当前曲目编号：%@" : @"Current track ID: %@"), identifier];
        } else return reply(context, AppleInvalidInput, nullptr, 0);
        if (!allowed || !allowed(context)) return reply(context, ApplePermissionDenied, nullptr, 0);
        YonderConfirmWrite(prompt, detail, ^(BOOL confirmed) {
            if (!confirmed) return reply(context, AppleCancelled, nullptr, 0);
            dispatch_queue_t queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
#if !TARGET_OS_OSX
            if (use != Use::Search) queue = dispatch_get_main_queue();
#endif
            dispatch_async(queue, ^{
                @autoreleasepool {
                    MusicLibraryGrant grant = ^bool(Use requested, NSString *track) {
                        return requested == use && (track == identifier || [track isEqual:identifier]) && allowed(context);
                    };
                    NSMutableDictionary *result = [@{@"kind":kind} mutableCopy];
                    int32_t status;
                    if (use == Use::Search) {
                        NSDictionary *page = nil;
                        status = YonderLibrarySearch(title, offset.unsignedIntegerValue, limit.unsignedIntegerValue, grant, &page);
                        if (status == AppleOK) [result addEntriesFromDictionary:page];
                    } else if (use == Use::CurrentID) {
                        NSString *current = nil;
                        status = YonderLibraryCurrentID(grant, &current);
                        if (status == AppleOK) result[@"id"] = current;
                    } else {
                        status = YonderLibraryPlayback(use, identifier, grant);
                        if (status == AppleOK) [result addEntriesFromDictionary:@{@"id":identifier, @"action":action, @"dispatched":@YES}];
                    }
                    if (!allowed(context) || !authorized()) status = ApplePermissionDenied;
                    if (status != AppleOK) return reply(context, status, nullptr, 0);
                    YonderReplyJSON(context, reply, result);
                }
            });
        });
    }
}
