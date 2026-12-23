#import <Foundation/Foundation.h>

// One fixture per run. Only trusted, local callbacks supply access and confirmation.
// No EventKit store or default implementation is provided.
@protocol YonderIsolatedCalendarStore <NSObject>
// Recheck the active account, device, write connection/version, exact confirmation
// and deadline against the trusted dispatch context. Never trust command flags.
- (BOOL)matchesConfirmedTargetForCommand:(NSDictionary *)command;
- (BOOL)hasFullAccess;
- (BOOL)isWritableIsolatedCalendar:(NSString *)calendarId;
// Read the original single, timed, non-invited event. Return nil for other
// event types. Fields: calendarId, eventId, revision, title, startsAt, endsAt, timeZone.
- (NSDictionary *)readSingleEvent:(NSString *)eventId;
// Atomically create a fresh event or compare and swap the expected revision.
// Recheck the target and event restrictions at commit. Return its ID or nil on uncertainty.
- (NSString *)saveCommand:(NSDictionary *)command;
@end

typedef NS_ENUM(NSInteger, YonderCalendarWriteError) {
    YonderCalendarInvalid = 1,
    YonderCalendarDenied,
    YonderCalendarConflict,
    YonderCalendarVerifyOriginal,
};

@interface YonderIsolatedCalendarWriter : NSObject
- (instancetype)init NS_UNAVAILABLE;
- (instancetype)initWithCalendarId:(NSString *)calendarId store:(id<YonderIsolatedCalendarStore>)store;
- (NSString *)executeJSON:(NSString *)json error:(NSError **)error;
- (NSDictionary *)execute:(NSDictionary *)command error:(NSError **)error;
@end
