#pragma once
#import <Foundation/Foundation.h>

static inline NSString *YonderMailLineEndings(NSString *body) {
    body = [body stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\n"];
    return [body stringByReplacingOccurrencesOfString:@"\r" withString:@"\n"];
}

static inline bool YonderMailDraftContainsReply(NSString *draft, NSString *reply) {
    NSString *actual = YonderMailLineEndings(draft);
    NSString *expected = YonderMailLineEndings(reply);
    return expected.length && ([actual isEqualToString:expected] ||
        [actual hasPrefix:[expected stringByAppendingString:@"\n"]]);
}
