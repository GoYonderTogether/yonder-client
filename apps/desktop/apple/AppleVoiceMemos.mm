#import "AppleResourceAttachment.h"
#import "VoiceMemosAccess.h"
#import <AVFoundation/AVFoundation.h>
#import <AppKit/AppKit.h>
#include <atomic>
#include <cmath>
#include <mutex>
#include <sqlite3.h>

static std::atomic<int32_t> permission{AppleUndetermined};

static bool databaseAccessDenied(sqlite3 *database, int result) {
    int systemError = database ? sqlite3_system_errno(database) : errno;
    return systemError == EACCES || systemError == EPERM || result == SQLITE_PERM || result == SQLITE_AUTH;
}

class RecordingDatabase {
public:
    sqlite3 *connection = nullptr;
    int32_t status = AppleReadFailed;

    explicit RecordingDatabase(NSString *directory) {
        NSString *path = [directory stringByAppendingPathComponent:@"CloudRecordings.db"];
        // Open the source in place for a consistent WAL view. The connector never changes its data.
        errno = 0;
        int result = sqlite3_open_v2(path.fileSystemRepresentation, &connection,
                                     SQLITE_OPEN_READONLY | SQLITE_OPEN_NOFOLLOW, nullptr);
        if (result == SQLITE_OK) status = AppleOK;
        else if (databaseAccessDenied(connection, result)) status = ApplePermissionDenied;
        else if ((connection ? sqlite3_system_errno(connection) : errno) == ENOENT) status = AppleUnavailable;
    }

    ~RecordingDatabase() { if (connection) sqlite3_close(connection); }
    RecordingDatabase(const RecordingDatabase &) = delete;
    RecordingDatabase &operator=(const RecordingDatabase &) = delete;
};

class RecordingQuery {
public:
    sqlite3_stmt *value = nullptr;
    int result;

    RecordingQuery(sqlite3 *database, const char *sql) {
        result = sqlite3_prepare_v2(database, sql, -1, &value, nullptr);
    }

    ~RecordingQuery() { sqlite3_finalize(value); }
    RecordingQuery(const RecordingQuery &) = delete;
    RecordingQuery &operator=(const RecordingQuery &) = delete;
};

static int32_t checkDatabase(NSURL *folder) {
    RecordingDatabase database(folder.path);
    if (database.status == ApplePermissionDenied) return AppleDenied;
    if (database.status != AppleOK) return AppleSourceUnavailable;
    RecordingQuery schema(database.connection,
        "SELECT ZUNIQUEID,ZDATE,ZDURATION,ZENCRYPTEDTITLE,ZCUSTOMLABEL,ZPATH,ZEVICTIONDATE "
        "FROM ZCLOUDRECORDING LIMIT 0");
    if (schema.value) return AppleGranted;
    if (databaseAccessDenied(database.connection, schema.result)) return AppleDenied;
    return schema.result == SQLITE_ERROR ? AppleUnsupported : AppleSourceUnavailable;
}

extern "C" int32_t yonder_voice_memos_status(bool probe) {
    if (!probe) return permission.load();
    @autoreleasepool {
        static std::mutex probeMutex;
        const std::lock_guard<std::mutex> lock(probeMutex);
        VoiceMemosAccess access;
        int32_t current = checkDatabase(access.url);
        permission.store(current);
        return current;
    }
}

extern "C" int32_t yonder_voice_memos_request(void) {
    int32_t current = AppleUndetermined;
    @autoreleasepool {
        VoiceMemosAccess access;
        current = checkDatabase(access.url);
    }
    if (current == AppleGranted) {
        permission.store(current);
        return current;
    }

    static std::mutex requestMutex;
    static bool requestInFlight = false;
    {
        std::lock_guard<std::mutex> lock(requestMutex);
        if (requestInFlight) return AppleUndetermined;
        requestInFlight = true;
    }
    struct RequestInFlightReset {
        bool *flag;
        std::mutex *mutex;
        ~RequestInFlightReset() {
            std::lock_guard<std::mutex> lock(*mutex);
            *flag = false;
        }
    } reset{&requestInFlight, &requestMutex};

    __block NSURL *selectedURL = nil;
    __block int32_t panelResult = AppleUndetermined;

    void (^runPanel)(void) = ^{
        @autoreleasepool {
            NSOpenPanel *panel = [NSOpenPanel openPanel];
            panel.canChooseDirectories = YES;
            panel.canChooseFiles = NO;
            panel.allowsMultipleSelection = NO;

            NSURL *folder = YonderVoiceMemosFolder();
            if (folder) {
                BOOL isDirectory = NO;
                if ([[NSFileManager defaultManager] fileExistsAtPath:folder.path isDirectory:&isDirectory] && isDirectory) {
                    panel.directoryURL = folder;
                } else {
                    panel.directoryURL = folder.URLByDeletingLastPathComponent;
                }
            }

            BOOL chinese = [NSLocale.preferredLanguages.firstObject hasPrefix:@"zh"];
            panel.prompt = chinese ? @"允许访问" : @"Allow Access";
            panel.message = chinese
                ? @"请选择“语音备忘录”的 Recordings 文件夹，以便 Yonder 读取录音，无需前往系统设置。"
                : @"Select the Voice Memos Recordings folder so Yonder can read recordings without going to System Settings.";

            if (NSApp) [NSApp activateIgnoringOtherApps:YES];

            NSModalResponse response = [panel runModal];
            if (response == NSModalResponseOK && panel.URL) {
                selectedURL = panel.URL;
                panelResult = AppleGranted;
            }
        }
    };

    if ([NSThread isMainThread]) runPanel();
    else dispatch_sync(dispatch_get_main_queue(), runPanel);

    if (panelResult != AppleGranted || !selectedURL) return AppleUndetermined;
    if (!IsVoiceMemosFolder(selectedURL)) return AppleDenied;

    NSError *bookmarkError = nil;
    NSData *bookmark = [selectedURL bookmarkDataWithOptions:(NSURLBookmarkCreationWithSecurityScope | NSURLBookmarkCreationSecurityScopeAllowOnlyReadAccess)
                                  includingResourceValuesForKeys:nil
                                                   relativeToURL:nil
                                                           error:&bookmarkError];
    if (!bookmark || bookmarkError) return AppleDenied;
    [NSUserDefaults.standardUserDefaults setObject:bookmark forKey:VoiceMemosBookmarkKey];

    int32_t status = AppleUndetermined;
    @autoreleasepool {
        VoiceMemosAccess updated;
        status = checkDatabase(updated.url);
    }
    permission.store(status);
    return status;
}

static NSString *columnText(sqlite3_stmt *row, int column) {
    const unsigned char *text = sqlite3_column_text(row, column);
    return text ? [NSString stringWithUTF8String:reinterpret_cast<const char *>(text)] : nil;
}

static id columnDate(sqlite3_stmt *row, int column, NSISO8601DateFormatter *formatter) {
    if (sqlite3_column_type(row, column) == SQLITE_NULL) return NSNull.null;
    double time = sqlite3_column_double(row, column);
    if (!std::isfinite(time) || time < -3.2e10 || time > 3.2e10) return NSNull.null;
    return [formatter stringFromDate:[NSDate dateWithTimeIntervalSinceReferenceDate:time]] ?: NSNull.null;
}

static id columnDuration(sqlite3_stmt *row, int column) {
    if (sqlite3_column_type(row, column) == SQLITE_NULL) return NSNull.null;
    double duration = sqlite3_column_double(row, column);
    return std::isfinite(duration) && duration >= 0 && duration < 3.2e10 ? @(llround(duration * 1000)) : NSNull.null;
}

static NSString *recordingFilename(NSString *path, NSString *directory);

static NSString *recordingFingerprint(int directory, NSString *name, off_t &budget) {
    if (directory < 0 || !name || budget == 0) return nil;
    int file = openat(directory, name.fileSystemRepresentation, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (file < 0) return nil;
    struct stat info = {};
    if (fstat(file, &info) != 0 || !S_ISREG(info.st_mode) || info.st_size <= 0 || info.st_size > budget) {
        close(file);
        return nil;
    }
    CC_SHA256_CTX digest;
    CC_SHA256_Init(&digest);
    off_t remaining = info.st_size;
    uint8_t chunk[64 * 1024];
    while (remaining > 0) {
        ssize_t count = read(file, chunk, (size_t)MIN(remaining, (off_t)sizeof(chunk)));
        if (count <= 0) break;
        CC_SHA256_Update(&digest, chunk, (CC_LONG)count);
        remaining -= count;
        budget -= count;
    }
    bool complete = remaining == 0 && read(file, chunk, 1) == 0;
    close(file);
    if (!complete) return nil;
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256_Final(hash, &digest);
    return YonderHashHex(hash);
}

static void listRecordings(sqlite3 *database, NSString *directory, NSDictionary *args,
                           void *context, YonderAppleReply reply) {
    // Recently Deleted items may still have a playable file until the app purges them.
    RecordingQuery query(database, "SELECT ZUNIQUEID,COALESCE(ZENCRYPTEDTITLE,ZCUSTOMLABEL),ZDATE,ZDURATION,ZPATH "
        "FROM ZCLOUDRECORDING WHERE ZUNIQUEID != '' AND ZPATH IS NOT NULL AND ZEVICTIONDATE IS NULL "
        "ORDER BY ZDATE DESC,Z_PK DESC LIMIT ? OFFSET ?");
    if (!query.value) {
        reply(context, databaseAccessDenied(database, query.result) ? ApplePermissionDenied : AppleUnavailable, nullptr, 0);
        return;
    }
    NSUInteger limit = YonderListLimit(args);
    sqlite3_bind_int(query.value, 1, (int)limit + 1);
    sqlite3_bind_int(query.value, 2, [args[@"offset"] intValue]);
    NSMutableArray *recordings = [NSMutableArray arrayWithCapacity:limit];
    NSISO8601DateFormatter *formatter = [NSISO8601DateFormatter new];
    int fd = open(directory.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    // Bound local I/O per list. A recording stays visible when its full-byte hash is unavailable.
    off_t fingerprintBudget = 16 * 1024 * 1024;
    bool more = false;
    int step = SQLITE_DONE;
    while ((step = sqlite3_step(query.value)) == SQLITE_ROW) {
        if (recordings.count == limit) { more = true; break; }
        NSString *identifier = columnText(query.value, 0);
        if (identifier.length == 0) continue;
        NSMutableDictionary *item = [@{@"id": identifier, @"title": YonderText(columnText(query.value, 1), 300),
            @"createdAt": columnDate(query.value, 2, formatter), @"durationMs": columnDuration(query.value, 3)} mutableCopy];
        NSString *name = recordingFilename(columnText(query.value, 4), directory);
        NSString *checksum = recordingFingerprint(fd, name, fingerprintBudget);
        if (checksum) item[@"sourceIdentity"] = @{@"contentSha256": checksum};
        [recordings addObject:item];
    }
    if (fd >= 0) close(fd);
    if (step == SQLITE_DONE || more) {
        YonderReplyJSON(context, reply, @{@"kind": @"apple_voice_memos_list", @"recordings": recordings,
                                         @"more": @(more)});
    } else reply(context, databaseAccessDenied(database, step) ? ApplePermissionDenied : AppleReadFailed, nullptr, 0);
}

static NSString *recordingFilename(NSString *path, NSString *directory) {
    if ([path hasPrefix:@"file://"]) {
        NSURL *url = [NSURL URLWithString:path];
        if (!url.isFileURL || (url.host.length != 0 && ![url.host isEqualToString:@"localhost"])) return nil;
        path = url.path;
    }
    NSString *file = path.lastPathComponent;
    NSString *extension = file.pathExtension.lowercaseString;
    if (![extension isEqualToString:@"m4a"] && ![extension isEqualToString:@"qta"]) return nil;
    if (path.isAbsolutePath) {
        return [path.stringByDeletingLastPathComponent isEqualToString:directory] ? file : nil;
    }
    return [file isEqualToString:path] ? file : nil;
}

// A bounded PCM transfer packet. The server sends every packet into the same recognition session.
static NSData *transcriptionWave(NSData *contents, NSString *extension, double startSeconds,
                                 int64_t *totalFrames, int32_t *status) {
    *status = AppleReadFailed;
    YonderTemporaryAttachmentDirectory temporary;
    if (!temporary.url) return nil;
    NSString *name = [@"original" stringByAppendingPathExtension:extension];
    NSURL *url = [temporary.url URLByAppendingPathComponent:name isDirectory:NO];
    if (![contents writeToURL:url options:NSDataWritingWithoutOverwriting error:nil]) return nil;
    AVAudioFile *file = [[AVAudioFile alloc] initForReading:url error:nil];
    double rate = file.processingFormat.sampleRate;
    if (!file || !std::isfinite(rate) || rate <= 0 || file.length <= 0) return nil;
    if (!std::isfinite(startSeconds) || startSeconds < 0) return nil;
    constexpr AVAudioFrameCount maximumFrames = 16000 * 120;
    AVAudioFramePosition firstFrame = llround(startSeconds * rate);
    int64_t firstOutputFrame = llround(startSeconds * 16000);
    *totalFrames = llround((double)file.length * 16000 / rate);
    if (firstFrame >= file.length || firstOutputFrame >= *totalFrames) { *status = AppleInvalidInput; return nil; }
    file.framePosition = firstFrame;
    AVAudioFrameCount wanted = (AVAudioFrameCount)MIN(*totalFrames - firstOutputFrame, maximumFrames);

    AVAudioFormat *target = [[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatInt16
        sampleRate:16000 channels:1 interleaved:YES];
    AVAudioConverter *converter = [[AVAudioConverter alloc] initFromFormat:file.processingFormat toFormat:target];
    AVAudioPCMBuffer *block = [[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat frameCapacity:4096];
    AVAudioPCMBuffer *output = [[AVAudioPCMBuffer alloc] initWithPCMFormat:target frameCapacity:wanted];
    if (!converter || !block || !output) return nil;
    converter.primeMethod = AVAudioConverterPrimeMethod_None;

    __block bool failed = false;
    AVAudioConverterOutputStatus result = [converter convertToBuffer:output error:nil
        withInputFromBlock:^AVAudioBuffer *(AVAudioPacketCount requested, AVAudioConverterInputStatus *next) {
            AVAudioFramePosition remaining = file.length - file.framePosition;
            if (remaining <= 0) { *next = AVAudioConverterInputStatus_EndOfStream; return nil; }
            AVAudioFrameCount count = (AVAudioFrameCount)MIN(remaining, MIN(requested, block.frameCapacity));
            if (![file readIntoBuffer:block frameCount:count error:nil]) failed = true;
            if (failed || block.frameLength == 0) { *next = AVAudioConverterInputStatus_EndOfStream; return nil; }
            *next = AVAudioConverterInputStatus_HaveData;
            return block;
        }];
    if (failed || result == AVAudioConverterOutputStatus_Error || output.frameLength != wanted) return nil;

    uint32_t bytes = output.frameLength * sizeof(int16_t);
    struct WaveHeader {
        char riff[4]; uint32_t frameSize; char wave[4]; char format[4]; uint32_t formatSize;
        uint16_t codec; uint16_t channels; uint32_t sampleRate; uint32_t byteRate;
        uint16_t alignment; uint16_t bitDepth; char data[4]; uint32_t dataSize;
    } header = {{'R','I','F','F'}, CFSwapInt32HostToLittle(bytes + 36), {'W','A','V','E'}, {'f','m','t',' '},
        CFSwapInt32HostToLittle(16), CFSwapInt16HostToLittle(1), CFSwapInt16HostToLittle(1),
        CFSwapInt32HostToLittle(16000), CFSwapInt32HostToLittle(32000),
        CFSwapInt16HostToLittle(2), CFSwapInt16HostToLittle(16), {'d','a','t','a'}, CFSwapInt32HostToLittle(bytes)};
    static_assert(sizeof(WaveHeader) == 44, "PCM WAV header is 44 bytes");
    NSMutableData *wave = [NSMutableData dataWithBytes:&header length:sizeof(header)];
    [wave appendBytes:output.int16ChannelData[0] length:bytes];
    *status = AppleOK;
    return wave;
}

static NSString *activeRecordingFilename(sqlite3 *database, NSString *directory, NSString *identifier) {
    RecordingQuery query(database, "SELECT ZPATH FROM ZCLOUDRECORDING WHERE ZUNIQUEID = ? AND ZEVICTIONDATE IS NULL LIMIT 2");
    if (!query.value) return nil;
    sqlite3_bind_text(query.value, 1, identifier.UTF8String, -1, SQLITE_TRANSIENT);
    int step = sqlite3_step(query.value);
    NSString *name = step == SQLITE_ROW ? recordingFilename(columnText(query.value, 0), directory) : nil;
    return name && sqlite3_step(query.value) == SQLITE_DONE ? name : nil;
}

static void readRecording(sqlite3 *database, NSString *directory, NSString *identifier,
                          bool transcribe, bool streaming, double startSeconds, void *context, YonderAppleReply reply) {
    NSString *name = activeRecordingFilename(database, directory, identifier);
    if (!name) {
        reply(context, AppleNotFound, nullptr, 0);
        return;
    }
    int fd = open(directory.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    if (fd < 0) {
        reply(context, errno == EPERM || errno == EACCES ? ApplePermissionDenied : AppleReadFailed, nullptr, 0);
        return;
    }
    int32_t status = AppleReadFailed;
    NSData *contents = YonderReadAttachment(fd, name, &status);
    close(fd);
    NSString *extension = name.pathExtension.lowercaseString;
    NSString *outName = transcribe ? @"recording.wav" : name;
    if (contents && transcribe) {
        uint8_t digest[CC_SHA256_DIGEST_LENGTH];
        if (streaming) CC_SHA256(contents.bytes, (CC_LONG)contents.length, digest);
        int64_t totalFrames = 0;
        contents = transcriptionWave(contents, extension, startSeconds, &totalFrames, &status);
        if (contents && streaming) {
            outName = [NSString stringWithFormat:@"recording-%@-%lld.wav", YonderHashHex(digest), (long long)totalFrames];
        }
    }
    if (contents && ![name isEqualToString:activeRecordingFilename(database, directory, identifier)]) {
        contents = nil;
        status = AppleNotFound;
    }
    NSString *mime = [extension isEqualToString:@"qta"] ? @"audio/quicktime" : @"audio/mp4";
    if (contents) YonderReplyAttachment(context, reply, outName,
        transcribe ? @"audio/wav" : mime, contents);
    else reply(context, status, nullptr, 0);
}

extern "C" void yonder_voice_memos_execute(int32_t operation, const char *arguments, void *context, YonderAppleReply reply) {
    @autoreleasepool {
        NSDictionary *args = [NSJSONSerialization JSONObjectWithData:
            [NSData dataWithBytes:arguments length:strlen(arguments)] options:0 error:nil];
        if (![args isKindOfClass:NSDictionary.class]) { reply(context, AppleInvalidInput, nullptr, 0); return; }
        VoiceMemosAccess access;
        NSString *directory = access.url.path;
        RecordingDatabase database(directory);
        if (database.status != AppleOK) {
            if (database.status == ApplePermissionDenied) permission.store(AppleDenied);
            reply(context, database.status, nullptr, 0);
        } else if (operation == 1 || operation == 2) {
            readRecording(database.connection, directory, args[@"id"], operation == 2, [args[@"streamingPcm"] boolValue],
                          [args[@"startMs"] doubleValue] / 1000.0, context, reply);
        } else if (operation == 0) listRecordings(database.connection, directory, args, context, reply);
        else reply(context, AppleInvalidInput, nullptr, 0);
    }
}
