#import "AppleCalendarWrite.h"

static NSDictionary *failWrite(NSError **error, YonderCalendarWriteError code) {
    if (error) *error = [NSError errorWithDomain:@"YonderIsolatedCalendar" code:code userInfo:nil];
    return nil;
}

static BOOL validText(NSString *text, NSUInteger limit) {
    if (![text isKindOfClass:NSString.class] || text.length > 2 * limit ||
        ![text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length)
        return NO;
    NSUInteger count = 0;
    for (NSUInteger i = 0; i < text.length; ++i) {
        unichar c = [text characterAtIndex:i];
        if (++count > limit || c < 32 || (c >= 127 && c <= 159)) return NO;
        if (CFStringIsSurrogateHighCharacter(c)) {
            if (++i == text.length || !CFStringIsSurrogateLowCharacter([text characterAtIndex:i])) return NO;
        } else if (CFStringIsSurrogateLowCharacter(c)) return NO;
    }
    return YES;
}

static BOOL validInstant(NSString *value) {
    if (value.length != 24 || [value hasPrefix:@"0000"]) return NO;
    NSISO8601DateFormatter *iso = [NSISO8601DateFormatter new];
    iso.formatOptions = NSISO8601DateFormatWithInternetDateTime | NSISO8601DateFormatWithFractionalSeconds;
    NSDate *date = [iso dateFromString:value];
    return date && [[iso stringFromDate:date] isEqual:value];
}

static NSDictionary *parseCommand(NSDictionary *input) {
    if (![input isKindOfClass:NSDictionary.class]) return nil;
    NSArray *keys = @[@"operation", @"requestId", @"calendarId", @"title", @"startsAt", @"endsAt", @"timeZone"];
    if ([input[@"operation"] isEqual:@"apple_calendar_update"])
        keys = [keys arrayByAddingObjectsFromArray:@[@"eventId", @"expectedRevision"]];
    else if (![input[@"operation"] isEqual:@"apple_calendar_create"]) return nil;
    if (keys.count != input.count) return nil;
    NSMutableDictionary *snapshot = [NSMutableDictionary dictionary];
    for (NSString *key in keys) {
        NSUInteger limit = [key isEqual:@"title"] ? 512 : [key isEqual:@"timeZone"] ? 128 : 1024;
        if (!validText(input[key], limit)) return nil;
        snapshot[key] = [input[key] copy];
    }
    NSString *zone = snapshot[@"timeZone"];
    if (!validInstant(snapshot[@"startsAt"]) || !validInstant(snapshot[@"endsAt"]) ||
        [snapshot[@"startsAt"] compare:snapshot[@"endsAt"]] != NSOrderedAscending ||
        [zone rangeOfString:@"^[A-Za-z]" options:NSRegularExpressionSearch].location != 0 ||
        [zone rangeOfString:@"^(GMT|UTC)[+-]" options:NSRegularExpressionSearch].location == 0 ||
        ![NSTimeZone timeZoneWithName:zone]) return nil;
    return [snapshot copy];
}

@implementation YonderIsolatedCalendarWriter {
    NSString *_calendarId;
    id<YonderIsolatedCalendarStore> _store;
    NSLock *_lock;
    NSMutableSet *_used;
    NSDictionary *_event;
    BOOL _uncertain;
}

- (instancetype)initWithCalendarId:(NSString *)calendarId store:(id<YonderIsolatedCalendarStore>)store {
    if (!(self = [super init]) || !validText(calendarId, 1024) || !store) return nil;
    _calendarId = [calendarId copy];
    _store = store;
    _lock = [NSLock new];
    _used = [NSMutableSet set];
    return self;
}

- (BOOL)authorized:(NSDictionary *)command {
    return [_store matchesConfirmedTargetForCommand:command] && [_store hasFullAccess] &&
        [_store isWritableIsolatedCalendar:_calendarId];
}

- (NSString *)executeJSON:(NSString *)json error:(NSError **)error {
    NSData *bytes = [json dataUsingEncoding:NSUTF8StringEncoding];
    id input = bytes ? [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nil] : nil;
    NSDictionary *receipt = [self execute:input error:error];
    if (!receipt) return nil;
    NSData *encoded = [NSJSONSerialization dataWithJSONObject:receipt options:0 error:error];
    return encoded ? [[NSString alloc] initWithData:encoded encoding:NSUTF8StringEncoding] : nil;
}

- (NSDictionary *)execute:(NSDictionary *)input error:(NSError **)error {
    if (![_lock tryLock]) return failWrite(error, YonderCalendarConflict);
    @try {
        if (_uncertain) return failWrite(error, YonderCalendarVerifyOriginal);
        NSDictionary *command = parseCommand(input);
        if (!command) return failWrite(error, YonderCalendarInvalid);
        NSString *request = command[@"requestId"];
        if ([_used containsObject:request]) return failWrite(error, YonderCalendarConflict);
        [_used addObject:request];
        if (![command[@"calendarId"] isEqual:_calendarId] || ![self authorized:command])
            return failWrite(error, YonderCalendarDenied);

        NSString *target = command[@"eventId"];
        if (target) {
            if (![target isEqual:_event[@"eventId"]] ||
                ![command[@"expectedRevision"] isEqual:_event[@"revision"]] ||
                ![_event isEqual:[_store readSingleEvent:target]])
                return failWrite(error, YonderCalendarConflict);
        } else if (_event) return failWrite(error, YonderCalendarConflict);
        if (![self authorized:command]) return failWrite(error, YonderCalendarDenied);

        // Any interrupted or ambiguous commit closes this run, even for a new request ID.
        _uncertain = YES;
        NSString *saved = [[_store saveCommand:command] copy];
        if (!validText(saved, 1024) || (target && ![target isEqual:saved]) || ![self authorized:command])
            return failWrite(error, YonderCalendarVerifyOriginal);
        NSDictionary *original = [_store readSingleEvent:saved];
        NSString *revision = original[@"revision"];
        if (!validText(revision, 1024) || [revision isEqual:command[@"expectedRevision"]])
            return failWrite(error, YonderCalendarVerifyOriginal);
        NSMutableDictionary *expected = [[command dictionaryWithValuesForKeys:
            @[@"calendarId", @"title", @"startsAt", @"endsAt", @"timeZone"]] mutableCopy];
        expected[@"eventId"] = saved;
        expected[@"revision"] = [revision copy];
        if (![expected isEqual:original] || ![self authorized:command])
            return failWrite(error, YonderCalendarVerifyOriginal);
        _event = [expected copy];
        expected[@"requestId"] = request;
        expected[@"kind"] = command[@"operation"];
        _uncertain = NO;
        return [expected copy];
    } @finally {
        [_lock unlock];
    }
}
@end
