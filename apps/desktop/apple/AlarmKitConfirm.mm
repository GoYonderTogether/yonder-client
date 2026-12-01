#import "AppleWriteConfirm.h"

extern "C" void yonder_ios_alarm_confirm(const char *title, const char *message, void *context,
                                         void (*reply)(void *, bool)) {
    YonderConfirmWrite([NSString stringWithUTF8String:title], [NSString stringWithUTF8String:message],
                       ^(BOOL accepted) { reply(context, accepted); });
}
