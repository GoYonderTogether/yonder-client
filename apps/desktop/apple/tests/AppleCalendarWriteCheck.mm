#import "MemoryCalendar.h"
#include <cassert>

static NSDictionary *create(NSString *request) {
    return @{@"operation": @"apple_calendar_create", @"requestId": request, @"calendarId": @"cal1",
        @"title": @"隔离测试", @"startsAt": @"2027-01-02T02:00:00.000Z",
        @"endsAt": @"2027-01-02T03:00:00.000Z", @"timeZone": @"Asia/Shanghai"};
}

static NSMutableDictionary *update(NSString *request, NSString *revision) {
    NSMutableDictionary *command = [create(request) mutableCopy];
    command[@"operation"] = @"apple_calendar_update";
    command[@"eventId"] = @"evt1";
    command[@"expectedRevision"] = revision;
    return command;
}

static YonderIsolatedCalendarWriter *writer(MemoryCalendar *store) {
    return [[YonderIsolatedCalendarWriter alloc] initWithCalendarId:@"cal1" store:store];
}

static void reject(YonderIsolatedCalendarWriter *run, NSDictionary *command, YonderCalendarWriteError code) {
    NSError *error = nil;
    assert(![run execute:command error:&error] && error.code == code);
}

int main() {
    @autoreleasepool {
        MemoryCalendar *store = [MemoryCalendar new];
        YonderIsolatedCalendarWriter *run = writer(store);
        for (NSDictionary *fields in @[
            @{@"operation": @"apple_calendar_delete"}, @{@"recurrence": @YES}, @{@"attendees": @[]},
            @{@"confirmed": @YES}, @{@"requestId": @1}, @{@"title": @" "}, @{@"title": @"a\nb"},
            @{@"title": [@"x" stringByPaddingToLength:513 withString:@"x" startingAtIndex:0]},
            @{@"startsAt": @"2027-02-30T02:00:00.000Z", @"endsAt": @"2027-03-03T02:00:00.000Z"},
            @{@"startsAt": @"2027-01-02T02:00:00Z"}, @{@"endsAt": @"2027-01-02T02:00:00.000Z"},
            @{@"timeZone": @"GMT+08"}, @{@"timeZone": @"Nowhere/Unknown"}]) {
            NSMutableDictionary *bad = [create(@"invalid") mutableCopy];
            [bad addEntriesFromDictionary:fields];
            reject(run, bad, YonderCalendarInvalid);
        }
        NSMutableDictionary *other = [create(@"other") mutableCopy];
        other[@"calendarId"] = @"cal2";
        reject(run, other, YonderCalendarDenied);
        for (NSString *flag in @[@"wrongIdentity", @"expired", @"unconfirmed", @"revoked", @"readOnly"]) {
            [store setValue:@YES forKey:flag];
            reject(run, create(flag), YonderCalendarDenied);
            [store setValue:@NO forKey:flag];
        }
        assert(store.saves == 0);
        NSError *error = nil;
        assert(![run executeJSON:@"{" error:&error] && error.code == YonderCalendarInvalid);
        NSData *bytes = [NSJSONSerialization dataWithJSONObject:create(@"a") options:0 error:nil];
        NSString *json = [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding];
        NSString *result = [run executeJSON:json error:nullptr];
        NSDictionary *first = [NSJSONSerialization JSONObjectWithData:[result dataUsingEncoding:NSUTF8StringEncoding]
            options:0 error:nil];
        assert(first.count == 9 && [first[@"kind"] isEqual:@"apple_calendar_create"]);
        assert([first[@"eventId"] isEqual:@"evt1"] && [first[@"revision"] isEqual:@"v1"]);
        reject(run, create(@"a"), YonderCalendarConflict);
        reject(run, create(@"second"), YonderCalendarConflict);
        reject(writer(store), update(@"foreign", @"v1"), YonderCalendarConflict);
        reject(run, update(@"stale", @"v0"), YonderCalendarConflict);
        NSMutableDictionary *wrong = update(@"wrong", @"v1");
        wrong[@"eventId"] = @"evt2";
        reject(run, wrong, YonderCalendarConflict);
        for (NSString *flag in @[@"recurring", @"invited", @"allDay", @"mismatch"]) {
            [store setValue:@YES forKey:flag];
            reject(run, update(flag, @"v1"), YonderCalendarConflict);
            [store setValue:@NO forKey:flag];
        }
        store.revokeDuringRead = YES;
        reject(run, update(@"race", @"v1"), YonderCalendarDenied);
        store.revokeDuringRead = store.revoked = NO;
        assert(store.saves == 1);
        NSMutableDictionary *change = update(@"b", @"v1");
        change[@"title"] = @"改期";
        change[@"startsAt"] = @"2027-01-02T02:15:00.123Z";
        NSDictionary *second = [run execute:change error:nullptr];
        assert([second[@"kind"] isEqual:@"apple_calendar_update"] && [second[@"revision"] isEqual:@"v2"]);
        assert([store.event[@"title"] isEqual:@"改期"]);
        reject(run, update(@"b", @"v2"), YonderCalendarConflict);
        NSDictionary *restored = [run execute:update(@"c", @"v2") error:nullptr];
        assert([restored[@"revision"] isEqual:@"v3"] && store.saves == 3);
        for (NSString *key in @[@"calendarId", @"title", @"startsAt", @"endsAt", @"timeZone", @"eventId"])
            assert([first[key] isEqual:store.event[key]]);

        for (NSString *flag in @[@"timeout", @"unavailable", @"mismatch", @"staleRevision"]) {
            MemoryCalendar *broken = [MemoryCalendar new];
            YonderIsolatedCalendarWriter *attempt = writer(broken);
            BOOL stale = [flag isEqual:@"staleRevision"];
            if (stale) assert([attempt execute:create(@"initial") error:nullptr]);
            [broken setValue:@YES forKey:flag];
            reject(attempt, stale ? update(@"try", @"v1") : create(@"try"), YonderCalendarVerifyOriginal);
            [broken setValue:@NO forKey:flag];
            reject(attempt, create(@"new"), YonderCalendarVerifyOriginal);
            reject(attempt, update(@"new2", @"v1"), YonderCalendarVerifyOriginal);
            assert(broken.saves == (stale ? 2 : 1));
        }
    }
}
