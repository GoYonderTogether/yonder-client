#pragma once
#import <Foundation/Foundation.h>

static inline NSString *YonderEscapeNoteText(NSString *text) {
    text = [text stringByReplacingOccurrencesOfString:@"&" withString:@"&amp;"];
    text = [text stringByReplacingOccurrencesOfString:@"<" withString:@"&lt;"];
    text = [text stringByReplacingOccurrencesOfString:@">" withString:@"&gt;"];
    return [[text componentsSeparatedByString:@"\n"] componentsJoinedByString:@"</div><div>"];
}

static inline NSRegularExpression *YonderNoteMarkup() {
    static NSRegularExpression *formatting;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        formatting = [NSRegularExpression regularExpressionWithPattern:
            @"</?(html|body|div|p|b|strong)>|<br\\s*/?>" options:NSRegularExpressionCaseInsensitive error:nil];
    });
    return formatting;
}

static inline bool YonderNoteEditableHTML(NSString *body) {
    if (body.length == 0 || [body lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 64000) return false;
    NSString *text = [YonderNoteMarkup() stringByReplacingMatchesInString:body options:0
        range:NSMakeRange(0, body.length) withTemplate:@""];
    return ![text containsString:@"<"];
}

// A replacement must match one literal span in one HTML text node. Tags are visited only to find node boundaries.
static inline NSRange YonderNoteUniqueMatch(NSString *body, NSString *oldText, bool *ambiguous) {
    NSString *needle = YonderEscapeNoteText(oldText);
    if (!needle.length) return NSMakeRange(NSNotFound, 0);
    NSRange found = NSMakeRange(NSNotFound, 0);
    NSUInteger start = 0;
    NSArray<NSTextCheckingResult *> *tags = [YonderNoteMarkup() matchesInString:body options:0
        range:NSMakeRange(0, body.length)];
    NSRegularExpression *entityPattern = [NSRegularExpression regularExpressionWithPattern:
        @"&(?:[A-Za-z][A-Za-z0-9]+|#[0-9]+|#x[0-9a-fA-F]+);" options:0 error:nil];
    NSArray<NSTextCheckingResult *> *entities = [entityPattern matchesInString:body options:0
        range:NSMakeRange(0, body.length)];
    NSUInteger entityIndex = 0;
    for (NSUInteger index = 0; index <= tags.count; ++index) {
        NSUInteger end = index == tags.count ? body.length : tags[index].range.location;
        for (NSUInteger offset = start; offset < end;) {
            NSRange next = [body rangeOfString:needle options:NSLiteralSearch range:NSMakeRange(offset, end - offset)];
            if (next.location == NSNotFound) break;
            offset = next.location + 1;
            bool wholeEntities = true;
            while (entityIndex < entities.count && NSMaxRange(entities[entityIndex].range) <= next.location)
                ++entityIndex;
            for (NSUInteger check = entityIndex; check < entities.count; ++check) {
                NSRange entity = entities[check].range;
                if (entity.location >= NSMaxRange(next)) break;
                if (NSIntersectionRange(entity, next).length != entity.length) { wholeEntities = false; break; }
            }
            if (!wholeEntities) continue;
            if (found.location != NSNotFound) {
                *ambiguous = true;
                return NSMakeRange(NSNotFound, 0);
            }
            found = next;
        }
        if (index < tags.count) start = NSMaxRange(tags[index].range);
    }
    return found;
}
