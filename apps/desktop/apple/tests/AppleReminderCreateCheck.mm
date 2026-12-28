// Standalone macOS check. No store is opened and no permission prompt is invoked.
#define YONDER_CONFIGURED_REMINDERS 1
#import "../AppleReminders.mm"
#include <cassert>

@interface ReminderFixture : NSObject
@property(copy) NSString *title;
@property(copy) NSString *calendarIdentifier;
@property BOOL allowsContentModifications;
@property(strong) id source;
@property(strong) EKCalendar *calendar;
@property(copy) NSString *calendarItemIdentifier;
@property(copy) NSString *notes;
@property(getter=isCompleted) BOOL completed;
@property(copy) NSDateComponents *dueDateComponents;
@property(copy) NSArray *recurrenceRules;
@property(copy) NSArray *alarms;
@end
@implementation ReminderFixture
@end

static void rejected(void *context, int32_t status, const void *, size_t) {
    *static_cast<int32_t *>(context) = status;
}

int main() {
    @autoreleasepool {
        // An old dispatcher must never interpret the new request as a default-list write.
        int32_t status = -1;
        yonder_apple_reminders_write("apple_reminders_create", R"({"title":"QA","calendar":"Work"})",
            &status, nullptr, rejected);
        assert(status == AppleInvalidInput);
        status = -1;
        yonder_apple_reminders_write("apple_reminders_create_configured", "{}", &status, nullptr, rejected);
        assert(status == AppleInvalidInput);

        NSDictionary *simple = @{@"title": @"QA", @"calendar": @"Work"};
        assert(configuredReminderArgs(simple));
        assert(!configuredReminderArgs(@{@"title": @"QA"}));
        for (NSDictionary *patch in @[@{@"calendar": @" "}, @{@"calendar": NSNull.null}, @{@"accountId": @"other"},
            @{@"recurrence": @"daily"}, @{@"dueAt": @"2027-06-01"}, @{@"dueAt": @"2027-06-01T10:00:00"},
            @{@"dueAt": @"2027-06-01T10:00:00Z", @"recurrence": @"hourly"}]) {
            NSMutableDictionary *args = [simple mutableCopy];
            [args addEntriesFromDictionary:patch];
            assert(!configuredReminderArgs(args));
        }

        ReminderFixture *list = [ReminderFixture new];
        list.title = @"Work";
        list.calendarIdentifier = @"only";
        EKCalendar *target = (EKCalendar *)list;
        assert(!uniqueReminderList(@[target], @"Work", nil));
        list.allowsContentModifications = YES;
        assert(uniqueReminderList(@[target], @"Work", @"only") == target);
        assert(!uniqueReminderList(@[target], @"Other", nil));
        assert(!uniqueReminderList(@[target], @"Work", @"replaced"));
        ReminderFixture *other = [ReminderFixture new];
        other.title = @"Work";
        other.calendarIdentifier = @"unrelated";
        assert(!uniqueReminderList((@[target, (EKCalendar *)other]), @"Work", nil));
        other.allowsContentModifications = YES;
        assert(!uniqueReminderList((@[target, (EKCalendar *)other]), @"Work", nil));

        ReminderFixture *saved = [ReminderFixture new];
        saved.title = @"QA";
        saved.calendar = target;
        saved.calendarItemIdentifier = @"item";
        EKReminder *item = (EKReminder *)saved;
        assert(configuredReminderMatches(item, @"item", @"only", simple, nil));
        assert(!configuredReminderMatches(item, @"item", @"wrong", simple, nil));
        assert(!configuredReminderMatches(item, @"wrong", @"only", simple, nil));
        NSString *date = @"2027-06-01T10:00:00+08:00";
        NSDate *due = [[NSISO8601DateFormatter new] dateFromString:date];
        saved.dueDateComponents = [YonderLocalCalendar() components:NSCalendarUnitYear | NSCalendarUnitMonth |
            NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute | NSCalendarUnitSecond fromDate:due];
        saved.alarms = @[[EKAlarm alarmWithRelativeOffset:0]];
        // Date-only readback must not be mistaken for a timed midnight recurrence.
        NSDateComponents *timed = saved.dueDateComponents;
        NSDateComponents *day = [YonderLocalCalendar() components:NSCalendarUnitYear | NSCalendarUnitMonth |
            NSCalendarUnitDay fromDate:due];
        NSDate *midnight = [YonderLocalCalendar() dateFromComponents:day];
        NSDictionary *weekly = @{@"title": @"QA", @"calendar": @"Work",
            @"dueAt": [[NSISO8601DateFormatter new] stringFromDate:midnight], @"recurrence": @"weekly"};
        saved.recurrenceRules = @[simpleReminderRule(@"weekly")];
        saved.dueDateComponents = day;
        assert(!configuredReminderMatches(item, @"item", @"only", weekly, midnight));
        day.hour = day.minute = 0;
        saved.dueDateComponents = day;
        assert(configuredReminderMatches(item, @"item", @"only", weekly, midnight));
        saved.dueDateComponents = timed;
        NSDictionary *kinds = @{@"daily": @(EKRecurrenceFrequencyDaily), @"weekly": @(EKRecurrenceFrequencyWeekly),
            @"monthly": @(EKRecurrenceFrequencyMonthly), @"yearly": @(EKRecurrenceFrequencyYearly)};
        for (NSString *kind in kinds) {
            NSDictionary *args = @{@"title": @"QA", @"calendar": @"Work", @"dueAt": date, @"recurrence": kind};
            assert(configuredReminderArgs(args));
            EKRecurrenceRule *rule = simpleReminderRule(kind);
            assert([@(rule.frequency) isEqual:kinds[kind]]);
            assert([configuredReminderPreview(args, target, due, YES) containsString:@"无结束日期"]);
            assert([configuredReminderPreview(args, target, due, NO) containsString:kind]);
            saved.recurrenceRules = @[rule];
            assert(configuredReminderMatches(item, @"item", @"only", args, due));
            assert(!configuredReminderMatches(item, @"item", @"only", args, [due dateByAddingTimeInterval:60]));
            saved.recurrenceRules = @[];
            assert(!configuredReminderMatches(item, @"item", @"only", args, due));
            saved.recurrenceRules = @[[[EKRecurrenceRule alloc] initRecurrenceWithFrequency:rule.frequency interval:2 end:nil]];
            assert(!configuredReminderMatches(item, @"item", @"only", args, due));
        }
    }
}
