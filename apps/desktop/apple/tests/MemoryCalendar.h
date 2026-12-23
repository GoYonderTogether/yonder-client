#import "../AppleCalendarWrite.h"

@interface MemoryCalendar : NSObject <YonderIsolatedCalendarStore>
@property BOOL wrongIdentity, expired, unconfirmed, revoked, readOnly, revokeDuringRead;
@property BOOL unavailable, mismatch, timeout, staleRevision, recurring, invited, allDay;
@property NSUInteger saves;
@property(copy) NSDictionary *event;
@end

@implementation MemoryCalendar
- (BOOL)matchesConfirmedTargetForCommand:(NSDictionary *)command {
    return !_wrongIdentity && !_expired && !_unconfirmed && [command[@"calendarId"] isEqual:@"cal1"];
}
- (BOOL)hasFullAccess { return !_revoked; }
- (BOOL)isWritableIsolatedCalendar:(NSString *)calendarId {
    return !_readOnly && [calendarId isEqual:@"cal1"];
}
- (NSDictionary *)readSingleEvent:(NSString *)eventId {
    if (_revokeDuringRead) _revoked = YES;
    if (_unavailable || _recurring || _invited || _allDay || ![eventId isEqual:_event[@"eventId"]]) return nil;
    if (!_mismatch) return _event;
    NSMutableDictionary *changed = [_event mutableCopy];
    changed[@"title"] = @"different";
    return changed;
}
- (NSString *)saveCommand:(NSDictionary *)command {
    if (_event && ![_event[@"revision"] isEqual:command[@"expectedRevision"]]) return nil;
    ++_saves;
    self.event = @{@"calendarId": @"cal1", @"eventId": @"evt1",
        @"revision": _staleRevision ? @"v1" : [NSString stringWithFormat:@"v%lu", (unsigned long)_saves],
        @"title": command[@"title"], @"timeZone": command[@"timeZone"],
        @"startsAt": command[@"startsAt"], @"endsAt": command[@"endsAt"]};
    return _timeout ? nil : @"evt1";
}
@end
