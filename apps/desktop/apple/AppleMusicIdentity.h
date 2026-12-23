#pragma once
#import <Foundation/Foundation.h>

static inline NSString *YonderMusicIdentity(NSString *storeID, uint64_t persistentID) {
    // MediaPlayer returns "0" for library-only items, even across different tracks.
    if (storeID.length && ![storeID isEqualToString:@"0"]) return storeID;
    return persistentID ? [@(persistentID) stringValue] : nil;
}
