// clang++ -std=c++17 -fobjc-arc tests/DesktopWindowCheck.mm -framework AppKit -framework ApplicationServices -framework ImageIO -framework UniformTypeIdentifiers -o /tmp/DesktopWindowCheck
// Native matcher with deterministic window lists. No window discovery, permissions or real input.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#include <cassert>

static NSArray *listed;
static NSArray *accessible;
static int presses;
static CFArrayRef fakeWindows(CGWindowListOption, CGWindowID) {
    return (CFArrayRef)CFBridgingRetain(listed);
}
static AXUIElementRef fakeApp(pid_t) {
    return (AXUIElementRef)CFBridgingRetain(@"app");
}
static AXError fakeAttribute(AXUIElementRef element, CFStringRef key, CFTypeRef *out) {
    if (CFEqual(key, kAXWindowsAttribute)) {
        *out = CFBridgingRetain(accessible);
        return kAXErrorSuccess;
    }
    NSDictionary *row = (__bridge NSDictionary *)element;
    CGRect rect = [row[@"frame"] rectValue];
    if (CFEqual(key, kAXTitleAttribute)) *out = CFBridgingRetain(row[@"title"]);
    else if (CFEqual(key, kAXPositionAttribute)) *out = AXValueCreate((AXValueType)kAXValueCGPointType, &rect.origin);
    else if (CFEqual(key, kAXSizeAttribute)) *out = AXValueCreate((AXValueType)kAXValueCGSizeType, &rect.size);
    else return kAXErrorNoValue;
    return kAXErrorSuccess;
}
static AXError fakePress(AXUIElementRef, CFStringRef) {
    ++presses;
    return kAXErrorSuccess;
}
#define CGWindowListCopyWindowInfo fakeWindows
#define AXUIElementCreateApplication fakeApp
#define AXUIElementCopyAttributeValue fakeAttribute
#define AXUIElementCopyActionNames(element, names) kAXErrorNoValue
#define AXUIElementPerformAction fakePress
#import "../DesktopControl.mm"

static NSDictionary *cg(NSNumber *number, NSString *title, CGRect frame) {
    return @{(__bridge id)kCGWindowNumber:number, (__bridge id)kCGWindowOwnerPID:@17,
             (__bridge id)kCGWindowName:title,
             (__bridge id)kCGWindowBounds:CFBridgingRelease(CGRectCreateDictionaryRepresentation(frame))};
}

int main() {
    @autoreleasepool {
        CGRect left = CGRectMake(-900, 40, 700, 540);
        CGRect right = CGRectMake(50, 60, 700, 540);
        NSDictionary *a = @{@"frame":[NSValue valueWithRect:left], @"title":@"Notes"};
        NSDictionary *b = @{@"frame":[NSValue valueWithRect:right], @"title":@"Notes"};
        listed = @[cg(@1, @"Notes", left), cg(@2, @"Notes", right)];
        accessible = @[a, b];
        auto matches = [](NSDictionary *expected) {
            AXUIElementRef found = windowElement("2", 17);
            assert((__bridge NSDictionary *)found == expected);
            if (found) CFRelease(found);
        };
        matches(b);
        listed = @[cg(@2, @"", right)];
        matches(b);
        accessible = @[b, [b mutableCopy]];
        matches(nil);
        accessible = @[a];
        matches(nil);
        listed = @[];
        matches(nil);
        listed = @[cg(@2, @"Different", left)];
        matches(nil);
        listed = @[cg(@2, @"Notes", left)];
        assert(windowElement("2", 18) == nullptr);
        matches(a);
        // AX may omit one of two otherwise indistinguishable CG windows.
        listed = @[cg(@1, @"Notes", left), cg(@2, @"Notes", left)];
        matches(nil);
        listed = @[cg(@2, @"Notes", left)];

        // Only the synthetic AX root may be pressed, and only while still current.
        gWindowPid["2"] = 17;
        gWindowBounds["2"] = left;
        char *tree = yonder_desktop_read_ax("2", 1, 20);
        assert(strstr(tree, "\"ref\":\"n0\""));
        free(tree);
        auto click = [](const char *expected) {
            char *result = yonder_desktop_input(R"({"windowId":"2","action":"click","ref":"n0"})", false);
            assert(strstr(result, expected));
            free(result);
        };
        click("changed");
        assert(presses == 1);
        accessible = @[@{@"frame":[NSValue valueWithRect:left], @"title":@"Notes", @"identity":@3}];
        click("element_not_found");
        listed = @[];
        click("window_not_found");
        assert(presses == 1);
        resetRefs();
    }
}
