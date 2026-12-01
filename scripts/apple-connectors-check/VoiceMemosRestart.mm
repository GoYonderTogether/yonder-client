#import "../../apps/desktop/apple/VoiceMemosAccess.h"
#include <sqlite3.h>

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

static int prepare() {
    NSError *error;
    if (![NSFileManager.defaultManager createDirectoryAtURL:testFolder withIntermediateDirectories:YES attributes:nil error:&error]) {
        fprintf(stderr, "Fixture folder: %s\n", error.localizedDescription.UTF8String);
        return 1;
    }
    NSString *path = [testFolder URLByAppendingPathComponent:@"CloudRecordings.db"].path;
    sqlite3 *db = nullptr;
    if (sqlite3_open(path.fileSystemRepresentation, &db) != SQLITE_OK) return 2;
    int outcome = sqlite3_exec(db,
        "CREATE TABLE ZCLOUDRECORDING (Z_PK INT, ZUNIQUEID TEXT, ZDATE REAL, ZDURATION REAL, "
        "ZENCRYPTEDTITLE TEXT, ZCUSTOMLABEL TEXT, ZPATH TEXT, ZEVICTIONDATE REAL);"
        "INSERT INTO ZCLOUDRECORDING VALUES (1,'fixture-memo',1,2,'Yonder synthetic memo',NULL,'fixture.m4a',NULL);",
        nullptr, nullptr, nullptr);
    sqlite3_close(db);
    if (outcome != SQLITE_OK) return 3;
    NSData *bookmark = [testFolder bookmarkDataWithOptions:NSURLBookmarkCreationWithSecurityScope |
        NSURLBookmarkCreationSecurityScopeAllowOnlyReadAccess includingResourceValuesForKeys:nil relativeToURL:nil error:&error];
    if (!bookmark) {
        fprintf(stderr, "Fixture bookmark: %s\n", error.localizedDescription.UTF8String);
        return 4;
    }
    [NSUserDefaults.standardUserDefaults setObject:bookmark forKey:VoiceMemosBookmarkKey];
    [NSUserDefaults.standardUserDefaults synchronize];
    return 0;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 3) return 9;
        testFolder = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[2]] isDirectory:YES];
        NSString *command = [NSString stringWithUTF8String:argv[1]];
        if ([command isEqualToString:@"prepare"]) return prepare();
        if ([command isEqualToString:@"revoke"]) {
            [NSUserDefaults.standardUserDefaults removeObjectForKey:VoiceMemosBookmarkKey];
            [NSUserDefaults.standardUserDefaults synchronize];
            return 0;
        }
        if (yonder_voice_memos_status(false) != AppleUndetermined) return 10;
        bool verified = false;
        if ([command isEqualToString:@"restore"]) {
            if (yonder_voice_memos_status(true) != AppleGranted) return 11;
            yonder_voice_memos_execute(0, "{\"limit\":1}", &verified, capture);
            if (!verified) return 12;
            puts("fresh process restored the bookmark and listed the synthetic memo");
            return 0;
        }
        if (yonder_voice_memos_status(true) != AppleUndetermined) return 13;
        yonder_voice_memos_execute(0, "{\"limit\":1}", &verified, capture);
        if (verified) return 14;
        puts("fresh process could not read after removal of the bookmark");
        return 0;
    }
}
