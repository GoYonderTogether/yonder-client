#pragma once
#import "AppleWriteConfirm.h"
#import <EventKit/EventKit.h>

// Only the trusted dispatcher can supply this callback. Recheck the live account, device,
// configured-create capability, grant revision, expiry and cancellation on every call.
// A null calendar ID checks access before listing. A non-null ID must also be in scope.
typedef bool (*YonderReminderTargetAllowed)(void *, const char *);

static NSDictionary<NSString *, NSNumber *> *reminderFrequencies() {
    return @{@"daily": @(EKRecurrenceFrequencyDaily), @"weekly": @(EKRecurrenceFrequencyWeekly),
             @"monthly": @(EKRecurrenceFrequencyMonthly), @"yearly": @(EKRecurrenceFrequencyYearly)};
}

static BOOL reminderText(id value, NSUInteger limit, BOOL multiline = NO) {
    if (![value isKindOfClass:NSString.class] || [value length] > limit ||
        ![value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length) return NO;
    for (NSUInteger i = 0; i < [value length]; i++) {
        unichar c = [value characterAtIndex:i];
        if ((c < 32 && !(multiline && c == '\n')) || (c >= 127 && c <= 159)) return NO;
    }
    return YES;
}

static BOOL configuredReminderArgs(NSDictionary *args) {
    if (!reminderText(args[@"title"], 120) || !reminderText(args[@"calendar"], 200)) return NO;
    for (NSString *key in args) {
        if (![@[@"title", @"calendar", @"notes", @"dueAt", @"recurrence"] containsObject:key]) return NO;
    }
    if (args[@"notes"] && !reminderText(args[@"notes"], 400, YES)) return NO;
    if (args[@"recurrence"] && (!args[@"dueAt"] || !reminderFrequencies()[args[@"recurrence"]])) return NO;
    NSString *due = args[@"dueAt"];
    if (!due) return YES;
    if (!reminderText(due, 25) || [due rangeOfString:
        @"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(Z|[+-][0-9]{2}:[0-9]{2})$"
        options:NSRegularExpressionSearch].location == NSNotFound) return NO;
    return [[NSISO8601DateFormatter new] dateFromString:due] != nil;
}

// Count all matching lists before checking write access. A read-only homonym is ambiguous too.
static EKCalendar *uniqueReminderList(NSArray<EKCalendar *> *calendars, NSString *name, NSString *expectedID) {
    EKCalendar *target = nil;
    for (EKCalendar *candidate in calendars) {
        if (![candidate.title isEqualToString:name]) continue;
        if (target) return nil;
        target = candidate;
    }
    if (!target.allowsContentModifications || !target.calendarIdentifier.length ||
        (expectedID && ![target.calendarIdentifier isEqual:expectedID])) return nil;
    return target;
}

static EKRecurrenceRule *simpleReminderRule(NSString *frequency) {
    NSNumber *code = frequency ? reminderFrequencies()[frequency] : nil;
    return code ? [[EKRecurrenceRule alloc] initRecurrenceWithFrequency:(EKRecurrenceFrequency)code.integerValue
        interval:1 end:nil] : nil;
}

static BOOL reminderRulesMatch(NSArray<EKRecurrenceRule *> *rules, NSString *frequency) {
    if (!frequency) return rules.count == 0;
    EKRecurrenceRule *rule = rules.firstObject;
    return rules.count == 1 && [reminderFrequencies()[frequency] isEqual:@(rule.frequency)] &&
        rule.interval == 1 && !rule.recurrenceEnd && !rule.daysOfTheWeek.count && !rule.daysOfTheMonth.count &&
        !rule.monthsOfTheYear.count && !rule.daysOfTheYear.count && !rule.weeksOfTheYear.count && !rule.setPositions.count;
}

static NSString *configuredReminderPreview(NSDictionary *args, EKCalendar *target, NSDate *due, BOOL chinese) {
    NSMutableArray *lines = [NSMutableArray arrayWithObjects:target.source.title ?: @"", target.title, args[@"title"], nil];
    if (args[@"notes"]) [lines addObject:args[@"notes"]];
    if (due) {
        NSDateFormatter *formatter = [NSDateFormatter new];
        formatter.dateStyle = NSDateFormatterLongStyle;
        formatter.timeStyle = NSDateFormatterLongStyle;
        [lines addObject:[NSString stringWithFormat:@"%@ (%@)", [formatter stringFromDate:due], formatter.timeZone.name]];
    }
    if (args[@"recurrence"]) {
        NSDictionary *names = @{@"daily": @"每天", @"weekly": @"每周", @"monthly": @"每月", @"yearly": @"每年"};
        [lines addObject:chinese ? [names[args[@"recurrence"]] stringByAppendingString:@"重复，无结束日期"]
                                 : [NSString stringWithFormat:@"Repeats %@, no end date", args[@"recurrence"]]];
    }
    return [lines componentsJoinedByString:@"\n"];
}
