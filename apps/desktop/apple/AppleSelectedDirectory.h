#pragma once
#import <Foundation/Foundation.h>
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

// Call off the main thread. The host owns the bookmark; never accept one from a model.
// A live check must bind the exact selection to account, device, grant revision and expiry.
namespace YonderSelectedDirectory {
enum class Status { ok, denied, cancelled, stale, invalid, unavailable, tooLarge, changed };
using Check = Status (^)(void);
struct Result {
    Status status;
    NSData *bytes = nil;  // bookmark or complete file, including a zero-length file
    NSArray<NSDictionary *> *entries = nil;
};
namespace detail {
struct FD {
    int value;
    explicit FD(int n) : value(n) {}
    ~FD() { if (value >= 0) close(value); }
    FD(const FD &) = delete;
    FD &operator=(const FD &) = delete;
};

static inline bool component(NSString *name) {
    for (NSUInteger i = 0; i < name.length; i++) {
        unichar c = [name characterAtIndex:i];
        if (c < 32 || (c >= 127 && c <= 159)) return false;
    }
    return name.length && ![name isEqual:@"."] && ![name isEqual:@".."] &&
        ![name containsString:@"/"] && ![name containsString:@"\\"] &&
        name.fileSystemRepresentation;
}

static inline Result scoped(NSURL *url, Check check, Result (^work)(NSURL *)) {
    Status state = check ? check() : Status::denied;
    if (state != Status::ok) return {state};
    if (!url.isFileURL || ![url startAccessingSecurityScopedResource]) return {Status::denied};
    @try {
        state = check();
        if (state != Status::ok) return {state};
        Result result = work(url.absoluteURL);
        state = check();
        return state == Status::ok ? result : Result{state};
    } @finally {
        [url stopAccessingSecurityScopedResource];
    }
}

static inline Result children(int fd, NSString *path, NSString *query, Check check) {
    int copy = dup(fd);
    if (copy < 0) return {Status::unavailable};
    DIR *dir = fdopendir(copy);
    if (!dir) { close(copy); return {Status::unavailable}; }
    NSMutableArray *rows = [NSMutableArray array];
    @try {
        while (true) {
            Status state = check();
            if (state != Status::ok) return {state};
            errno = 0;
            dirent *entry = readdir(dir);
            if (!entry) {
                if (errno) return {Status::unavailable};
                break;
            }
            NSString *name = [NSString stringWithUTF8String:entry->d_name];
            if (!component(name) || (query.length && ![name localizedCaseInsensitiveContainsString:query])) continue;
            struct stat info{};
            if (fstatat(fd, entry->d_name, &info, AT_SYMLINK_NOFOLLOW)) return {Status::changed};
            if (!S_ISDIR(info.st_mode) && !S_ISREG(info.st_mode)) continue;
            NSString *relative = path.length ? [path stringByAppendingPathComponent:name] : name;
            if ([relative lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 4096) continue;
            [rows addObject:@{@"name": name, @"relativePath": relative, @"directory": @(S_ISDIR(info.st_mode)),
                              @"size": @(S_ISREG(info.st_mode) ? info.st_size : 0)}];
        }
    } @finally {
        closedir(dir);
    }
    [rows sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
        return [a[@"name"] compare:b[@"name"] options:NSLiteralSearch];
    }];
    return {Status::ok, nil, [rows copy]};
}

static inline Result contents(int fd, NSUInteger limit, Check check) {
    struct stat before{}, after{};
    if (fstat(fd, &before) || !S_ISREG(before.st_mode) || before.st_size < 0) return {Status::invalid};
    if ((uint64_t)before.st_size > limit) return {Status::tooLarge};
    NSMutableData *bytes = [NSMutableData data];
    uint8_t buffer[32768];
    while (true) {
        Status state = check();
        if (state != Status::ok) return {state};
        ssize_t n = ::read(fd, buffer, sizeof(buffer));
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) return {Status::unavailable};
        if (!n) break;
        if ((NSUInteger)n > limit - bytes.length) return {Status::tooLarge};
        [bytes appendBytes:buffer length:(NSUInteger)n];
    }
    if (fstat(fd, &after) || before.st_size != after.st_size || (uint64_t)after.st_size != bytes.length ||
        before.st_mtimespec.tv_sec != after.st_mtimespec.tv_sec || before.st_mtimespec.tv_nsec != after.st_mtimespec.tv_nsec)
        return {Status::changed};
    return {Status::ok, bytes};
}

static inline Result access(NSURL *root, NSString *path, bool list, NSString *query, NSUInteger limit, Check check) {
    if (!path || (!list && !path.length)) return {Status::invalid};
    NSArray<NSString *> *parts = path.length ? [path componentsSeparatedByString:@"/"] : @[];
    for (NSString *name in parts) if (!component(name)) return {Status::invalid};
    return scoped(root, check, ^Result(NSURL *selected) {
        // Pin the selected directory. Resolve all children from its descriptor, never from a returned absolute path.
        FD dir(open(selected.path.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (dir.value < 0) return {Status::unavailable};
        NSURL *target = selected;
        for (NSUInteger i = 0; i < parts.count; i++) {
            NSString *part = parts[i];
            bool directory = list || i + 1 < parts.count;
            target = [target URLByAppendingPathComponent:part isDirectory:directory];
            if (i + 1 == parts.count) break;
            int next = openat(dir.value, part.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
            if (next < 0) return {Status::unavailable};
            close(dir.value);
            dir.value = next;
        }
        const char *leaf = parts.count ? parts.lastObject.fileSystemRepresentation : ".";
        struct stat initial{};
        if (fstatat(dir.value, leaf, &initial, AT_SYMLINK_NOFOLLOW) ||
            !(list ? S_ISDIR(initial.st_mode) : S_ISREG(initial.st_mode))) return {Status::invalid};
        if (!list && (uint64_t)initial.st_size > limit) return {Status::tooLarge};
        int parent = dir.value;
        __block Result result{Status::unavailable};
        NSError *error = nil;
        NSFileCoordinator *coordinator = [[NSFileCoordinator alloc] initWithFilePresenter:nil];
        [coordinator coordinateReadingItemAtURL:target options:0 error:&error byAccessor:^(NSURL *url) {
            Status state = check();
            if (state != Status::ok) { result = {state}; return; }
            if (![url.path isEqual:target.path]) { result = {Status::changed}; return; }
            FD item(openat(parent, leaf, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC | (list ? O_DIRECTORY : 0)));
            struct stat actual{};
            if (item.value < 0 || fstat(item.value, &actual) || initial.st_dev != actual.st_dev ||
                initial.st_ino != actual.st_ino) { result = {Status::changed}; return; }
            result = list ? children(item.value, path, query, check) : contents(item.value, limit, check);
        }];
        return error ? Result{Status::unavailable} : result;
    });
}

static inline Status resolveFolder(NSData *bookmark, NSURL **selected) {
    if (!bookmark.length) return Status::stale;
    BOOL stale = NO;
    NSError *error = nil;
    NSURL *url = [NSURL URLByResolvingBookmarkData:bookmark options:NSURLBookmarkResolutionWithoutUI
        relativeToURL:nil bookmarkDataIsStale:&stale error:&error];
    if (stale) return Status::stale;
    if (error) {
        if ([error.domain isEqual:NSCocoaErrorDomain] &&
            (error.code == NSFileReadNoPermissionError || error.code == NSFileReadCorruptFileError))
            return Status::stale;
        return Status::unavailable;
    }
    if (!url.isFileURL) return Status::stale;
    *selected = url;
    return Status::ok;
}

static inline Status openFailure(int code) {
    if (code == EACCES || code == EPERM) return Status::denied;
    if (code == ELOOP || code == ENOTDIR) return Status::stale;
    return Status::unavailable;
}

static inline Status probe(NSData *bookmark) {
    NSURL *url = nil;
    Status status = resolveFolder(bookmark, &url);
    if (status != Status::ok) return status;
    return scoped(url, ^{ return Status::ok; }, ^Result(NSURL *selected) {
        FD dir(open(selected.path.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        return {dir.value >= 0 ? Status::ok : openFailure(errno)};
    }).status;
}

static inline Result resolve(NSData *bookmark, NSString *path, bool list, NSString *query, NSUInteger limit, Check check) {
    Status state = check ? check() : Status::denied;
    if (state != Status::ok) return {state};
    if (!bookmark.length) return {Status::invalid};
    NSURL *url = nil;
    Status status = resolveFolder(bookmark, &url);
    if (status != Status::ok) return {status};
    return access(url, path, list, query, limit, check);
}
} // namespace detail

// Only pass a security-scoped URL directly from the user's directory picker.
static inline Result bookmark(NSURL *selection, Check check) {
    return detail::scoped(selection, check, ^Result(NSURL *url) {
        detail::FD dir(open(url.path.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC));
        if (dir.value < 0) return {Status::invalid};
        NSData *data = [selection bookmarkDataWithOptions:NSURLBookmarkCreationMinimalBookmark
            includingResourceValuesForKeys:nil relativeToURL:nil error:nil];
        return data.length ? Result{Status::ok, data} : Result{Status::unavailable};
    });
}
static inline Result list(NSData *bookmark, NSString *path, NSString *query, Check check) {
    return detail::resolve(bookmark, path, true, query, 0, check);
}
static inline Result readFile(NSData *bookmark, NSString *path, NSUInteger maxBytes, Check check) {
    return detail::resolve(bookmark, path, false, nil, maxBytes, check);
}
} // namespace YonderSelectedDirectory
