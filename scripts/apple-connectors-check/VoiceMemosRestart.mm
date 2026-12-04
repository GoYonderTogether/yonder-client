#import "../../apps/desktop/apple/VoiceMemosAccess.h"
#include <sqlite3.h>
#include <sys/stat.h>
#include <unistd.h>

extern "C" int32_t yonder_voice_memos_status(bool);
extern "C" void yonder_voice_memos_execute(int32_t, const char *, void *, YonderAppleReply);

static NSURL *testFolder;

NSURL *YonderFixtureRecordingsFolder() { return testFolder; }

static void capture(void *context, int32_t status, const void *bytes, size_t count) {
    NSDictionary *json = nil;
    if (status == AppleOK) {
        json = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:bytes length:count]
                                             options:0 error:nil];
    }
    bool *verified = (bool *)context;
    *verified = [json[@"kind"] isEqualToString:@"apple_voice_memos_list"] &&
        [[json[@"recordings"] firstObject][@"id"] isEqualToString:@"fixture-memo"];
}

static void captureStatus(void *context, int32_t status, const void *, size_t) { *static_cast<int32_t *>(context) = status; }

static NSURL *databaseURL() { return [testFolder URLByAppendingPathComponent:@"CloudRecordings.db"]; }

static bool hasStatus(bool probe, int32_t expected) {
    int32_t status = yonder_voice_memos_status(probe);
    if (status != expected) fprintf(stderr, "Voice Memos permission: expected %d, got %d\n", expected, status);
    return status == expected;
}

static int prepare() {
    NSError *error;
    if (![NSFileManager.defaultManager createDirectoryAtURL:testFolder withIntermediateDirectories:YES attributes:nil error:&error]) {
        fprintf(stderr, "Fixture folder: %s\n", error.localizedDescription.UTF8String);
        return 1;
    }
    NSString *path = databaseURL().path;
    sqlite3 *db = nullptr;
    if (sqlite3_open(path.fileSystemRepresentation, &db) != SQLITE_OK) return 2;
    int outcome = sqlite3_exec(db,
        "CREATE TABLE ZCLOUDRECORDING (Z_PK INT, ZUNIQUEID TEXT, ZDATE REAL, ZDURATION REAL, "
        "ZENCRYPTEDTITLE TEXT, ZCUSTOMLABEL TEXT, ZPATH TEXT, ZEVICTIONDATE REAL);"
        "INSERT INTO ZCLOUDRECORDING VALUES (1,'fixture-memo',1,2,'Yonder synthetic memo',NULL,'fixture.m4a',NULL);",
        nullptr, nullptr, nullptr);
    sqlite3_close(db);
    return outcome == SQLITE_OK ? 0 : 3;
}

static bool verifyDenied() {
    NSString *path = databaseURL().path;
    if (chmod(path.fileSystemRepresentation, 0000) != 0) return false;
    bool denied = hasStatus(true, AppleDenied);
    int32_t result = AppleOK;
    yonder_voice_memos_execute(0, "{\"limit\":1}", &result, captureStatus);
    bool restored = chmod(path.fileSystemRepresentation, 0600) == 0;
    return denied && result == ApplePermissionDenied && restored && hasStatus(true, AppleGranted);
}

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 3) return 9;
        testFolder = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[2]] isDirectory:YES];
        NSString *command = [NSString stringWithUTF8String:argv[1]];
        if ([command isEqualToString:@"prepare"]) return prepare();
        if (![command isEqualToString:@"verify"] || [NSUserDefaults.standardUserDefaults objectForKey:VoiceMemosBookmarkKey]) return 10;
        if (!hasStatus(false, AppleUndetermined)) return 11;
        if (!hasStatus(true, AppleGranted)) return 12;
        if (geteuid() != 0) {
            if (!verifyDenied()) return 18;
            puts("read was denied until file permissions returned, then the same process recovered");
        }
        if (![NSFileManager.defaultManager removeItemAtURL:databaseURL() error:nil]) return 13;
        if (!hasStatus(true, AppleSourceUnavailable)) return 14;
        int32_t result = AppleOK;
        yonder_voice_memos_execute(0, "{\"limit\":1}", &result, captureStatus);
        if (result != AppleUnavailable) return 15;
        if (prepare() != 0 || !hasStatus(true, AppleGranted)) return 16;
        bool verified = false;
        yonder_voice_memos_execute(0, "{\"limit\":1}", &verified, capture);
        if (!verified) return 17;
        puts("fresh process opened the library without a bookmark, recovered after it disappeared, and listed the synthetic memo");
        return 0;
    }
}
