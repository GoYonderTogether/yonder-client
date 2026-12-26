// macOS 14.2+ Core Audio Process Tap for system audio capture without virtual drivers
// or screen-recording permission prompts. Excludes Yonder's own process to avoid feedback.
#import <AudioToolbox/AudioToolbox.h>
#import <CoreAudio/AudioHardwareTapping.h>
#import <CoreAudio/CATapDescription.h>
#import <CoreAudio/CoreAudio.h>
#import <Foundation/Foundation.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

typedef void (*YonderSystemAudioCallback)(
    void *ctx,
    const float *samples,
    uint32_t frameCount,
    uint32_t sampleRate,
    uint32_t channels
);

@interface YonderSystemAudioHandle : NSObject
@property(nonatomic) AudioObjectID tapID;
@property(nonatomic) AudioObjectID aggregateID;
@property(nonatomic) AudioDeviceIOProcID ioProcID;
@property(nonatomic) YonderSystemAudioCallback callback;
@property(nonatomic) void *context;
@property(nonatomic) AudioStreamBasicDescription format;
@property(nonatomic, strong) dispatch_queue_t queue;
@property(nonatomic) BOOL started;
@end

@implementation YonderSystemAudioHandle
@end

static void writeErr(char *buf, size_t cap, const char *msg) {
    if (!buf || cap == 0) return;
    snprintf(buf, cap, "%s", msg ? msg : "system_audio_failed");
}

bool yonder_system_audio_supported(void) {
    if (@available(macOS 14.2, *)) {
        return true;
    }
    return false;
}

static AudioObjectID selfProcessObject(void) {
    pid_t pid = getpid();
    AudioObjectID objectID = kAudioObjectUnknown;
    UInt32 size = sizeof(objectID);
    AudioObjectPropertyAddress addr = {
        kAudioHardwarePropertyTranslatePIDToProcessObject,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };
    OSStatus status = AudioObjectGetPropertyData(
        kAudioObjectSystemObject, &addr, sizeof(pid), &pid, &size, &objectID);
    return status == noErr ? objectID : kAudioObjectUnknown;
}

static NSString *tapUIDString(AudioObjectID tapID) {
    CFStringRef uid = NULL;
    UInt32 size = sizeof(uid);
    AudioObjectPropertyAddress addr = {
        kAudioTapPropertyUID,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };
    if (AudioObjectGetPropertyData(tapID, &addr, 0, NULL, &size, &uid) != noErr || !uid) {
        return nil;
    }
    return (__bridge_transfer NSString *)uid;
}

static BOOL tapStreamFormat(AudioObjectID tapID, AudioStreamBasicDescription *outFormat) {
    UInt32 size = sizeof(*outFormat);
    AudioObjectPropertyAddress addr = {
        kAudioTapPropertyFormat,
        kAudioObjectPropertyScopeGlobal,
        kAudioObjectPropertyElementMain
    };
    return AudioObjectGetPropertyData(tapID, &addr, 0, NULL, &size, outFormat) == noErr;
}

void yonder_system_audio_stop(void *rawHandle) {
    if (!rawHandle) return;
    @autoreleasepool {
        YonderSystemAudioHandle *handle = (__bridge_transfer YonderSystemAudioHandle *)rawHandle;
        if (@available(macOS 14.2, *)) {
            if (handle.aggregateID != kAudioObjectUnknown) {
                if (handle.started && handle.ioProcID) {
                    AudioDeviceStop(handle.aggregateID, handle.ioProcID);
                    handle.started = NO;
                }
                if (handle.ioProcID) {
                    AudioDeviceDestroyIOProcID(handle.aggregateID, handle.ioProcID);
                    handle.ioProcID = NULL;
                }
                AudioHardwareDestroyAggregateDevice(handle.aggregateID);
                handle.aggregateID = kAudioObjectUnknown;
            }
            if (handle.tapID != kAudioObjectUnknown) {
                AudioHardwareDestroyProcessTap(handle.tapID);
                handle.tapID = kAudioObjectUnknown;
            }
        }
        handle.callback = NULL;
        handle.context = NULL;
    }
}

void *yonder_system_audio_start(
    YonderSystemAudioCallback callback,
    void *context,
    char *errBuf,
    size_t errCap
) {
    if (!callback) {
        writeErr(errBuf, errCap, "system_audio_invalid_callback");
        return NULL;
    }
    if (@available(macOS 14.2, *)) {
        @autoreleasepool {
            AudioObjectID selfObj = selfProcessObject();
            NSArray<NSNumber *> *excluded =
                selfObj != kAudioObjectUnknown ? @[@(selfObj)] : @[];
            CATapDescription *desc =
                [[CATapDescription alloc] initStereoGlobalTapButExcludeProcesses:excluded];
            desc.name = @"Yonder System Audio";
            desc.muteBehavior = CATapUnmuted;
            desc.privateTap = YES;

            AudioObjectID tapID = kAudioObjectUnknown;
            OSStatus status = AudioHardwareCreateProcessTap(desc, &tapID);
            if (status != noErr || tapID == kAudioObjectUnknown) {
                writeErr(errBuf, errCap, status == kAudioHardwareNotRunningError
                    ? "system_audio_unavailable"
                    : "system_audio_permission_denied");
                return NULL;
            }

            NSString *uid = tapUIDString(tapID);
            AudioStreamBasicDescription format = {0};
            if (!uid || !tapStreamFormat(tapID, &format) || format.mSampleRate <= 0 || format.mChannelsPerFrame == 0) {
                AudioHardwareDestroyProcessTap(tapID);
                writeErr(errBuf, errCap, "system_audio_format_unavailable");
                return NULL;
            }

            NSString *aggUID = [[NSUUID UUID] UUIDString];
            NSDictionary *aggDesc = @{
                @kAudioAggregateDeviceNameKey: @"Yonder System Audio Tap",
                @kAudioAggregateDeviceUIDKey: aggUID,
                @kAudioAggregateDeviceIsPrivateKey: @YES,
                @kAudioAggregateDeviceIsStackedKey: @NO,
                @kAudioAggregateDeviceTapAutoStartKey: @YES,
                @kAudioAggregateDeviceTapListKey: @[
                    @{
                        @kAudioSubTapUIDKey: uid,
                        @kAudioSubTapDriftCompensationKey: @YES,
                    }
                ],
            };

            AudioObjectID aggregateID = kAudioObjectUnknown;
            status = AudioHardwareCreateAggregateDevice((__bridge CFDictionaryRef)aggDesc, &aggregateID);
            if (status != noErr || aggregateID == kAudioObjectUnknown) {
                AudioHardwareDestroyProcessTap(tapID);
                writeErr(errBuf, errCap, "system_audio_aggregate_failed");
                return NULL;
            }

            YonderSystemAudioHandle *handle = [YonderSystemAudioHandle new];
            handle.tapID = tapID;
            handle.aggregateID = aggregateID;
            handle.callback = callback;
            handle.context = context;
            handle.format = format;
            handle.queue = dispatch_queue_create("net.yonder.system-audio", DISPATCH_QUEUE_SERIAL);

            uint32_t sampleRate = (uint32_t)llround(format.mSampleRate);
            uint32_t channels = (uint32_t)format.mChannelsPerFrame;
            BOOL isFloat = (format.mFormatFlags & kAudioFormatFlagIsFloat) != 0;
            BOOL isNonInterleaved = (format.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0;

            __weak YonderSystemAudioHandle *weakHandle = handle;
            AudioDeviceIOProcID ioProcID = NULL;
            status = AudioDeviceCreateIOProcIDWithBlock(
                &ioProcID,
                aggregateID,
                handle.queue,
                ^(const AudioTimeStamp * __unused inNow,
                  const AudioBufferList *inInputData,
                  const AudioTimeStamp * __unused inInputTime,
                  AudioBufferList * __unused outOutputData,
                  const AudioTimeStamp * __unused inOutputTime) {
                    YonderSystemAudioHandle *h = weakHandle;
                    if (!h || !h.callback || !inInputData || inInputData->mNumberBuffers == 0 || !isFloat) {
                        return;
                    }
                    const AudioBuffer *first = &inInputData->mBuffers[0];
                    if (!first->mData || first->mDataByteSize == 0) return;

                    if (!isNonInterleaved || inInputData->mNumberBuffers == 1) {
                        uint32_t bufChannels = first->mNumberChannels > 0 ? first->mNumberChannels : channels;
                        uint32_t frameCount = first->mDataByteSize / (sizeof(float) * bufChannels);
                        if (frameCount > 0) {
                            h.callback(h.context, (const float *)first->mData, frameCount, sampleRate, bufChannels);
                        }
                    } else {
                        uint32_t bufCount = inInputData->mNumberBuffers;
                        uint32_t frameCount = first->mDataByteSize / sizeof(float);
                        if (frameCount == 0 || frameCount > 16384 || bufCount > 8) return;
                        float interleaved[frameCount * bufCount];
                        for (uint32_t ch = 0; ch < bufCount; ch++) {
                            const float *src = (const float *)inInputData->mBuffers[ch].mData;
                            uint32_t chFrames = inInputData->mBuffers[ch].mDataByteSize / sizeof(float);
                            for (uint32_t f = 0; f < frameCount; f++) {
                                interleaved[f * bufCount + ch] = (src && f < chFrames) ? src[f] : 0.0f;
                            }
                        }
                        h.callback(h.context, interleaved, frameCount, sampleRate, bufCount);
                    }
                });
            if (status != noErr || !ioProcID) {
                yonder_system_audio_stop((__bridge_retained void *)handle);
                writeErr(errBuf, errCap, "system_audio_ioproc_failed");
                return NULL;
            }
            handle.ioProcID = ioProcID;

            status = AudioDeviceStart(aggregateID, ioProcID);
            if (status != noErr) {
                yonder_system_audio_stop((__bridge_retained void *)handle);
                writeErr(errBuf, errCap, "system_audio_start_failed");
                return NULL;
            }
            handle.started = YES;
            return (__bridge_retained void *)handle;
        }
    }
    writeErr(errBuf, errCap, "system_audio_unsupported");
    return NULL;
}
