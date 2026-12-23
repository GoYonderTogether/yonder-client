#pragma once
#import "AppleResourceBridge.h"

// Native-only. Do not wire the current-track grant here. The trusted host must
// recheck the distinct library scope and current device/session/revision. For a
// write it must also hold confirmation of this specific action and ID (on iOS
// selecting a song replaces the queue). No grant or confirmation comes from JSON.
enum class MusicLibraryUse { Search, PlaySong, Next, Previous, CurrentID };
typedef bool (^MusicLibraryGrant)(MusicLibraryUse use, NSString *trackID);

// Call search on a worker. Call playback on main for iOS, a worker for macOS.
// Return AppleResult status. A write returning AppleOK was dispatched only;
// verify the player's actual state separately before reporting success.
int32_t YonderLibrarySearch(NSString *title, NSUInteger offset, NSUInteger limit,
                            MusicLibraryGrant grant, NSDictionary **page);
// Same threading as playback. Use this ID for Next/Previous on this connection.
int32_t YonderLibraryCurrentID(MusicLibraryGrant grant, NSString **trackID);
int32_t YonderLibraryPlayback(MusicLibraryUse use, NSString *trackID, MusicLibraryGrant grant);
