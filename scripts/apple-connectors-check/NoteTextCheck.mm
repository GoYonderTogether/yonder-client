#import "../../apps/desktop/apple/AppleNoteText.h"
#include <cassert>

int main() {
    @autoreleasepool {
        NSString *note = @"<div>Soil &amp; water</div><div>Seedling</div>";
        assert(YonderNoteEditableHTML(note));
        assert(!YonderNoteEditableHTML(@"<div>Text</div><object>Attachment</object>"));
        bool ambiguous = false;
        NSRange match = YonderNoteUniqueMatch(note, @"Soil & water", &ambiguous);
        assert(match.location != NSNotFound && !ambiguous);
        NSString *edited = [note stringByReplacingCharactersInRange:match withString:YonderEscapeNoteText(@"<ready>")];
        assert([edited isEqualToString:@"<div>&lt;ready&gt;</div><div>Seedling</div>"]);
        assert(YonderNoteUniqueMatch(note, @"div", &ambiguous).location == NSNotFound && !ambiguous);
        assert(YonderNoteUniqueMatch(note, @"amp", &ambiguous).location == NSNotFound && !ambiguous);
        assert(YonderNoteUniqueMatch(@"<p>again</p><b>again</b>", @"again", &ambiguous).location == NSNotFound && ambiguous);
        puts("plain-note replacement preserves HTML, rejects complex markup and detects ambiguity");
    }
}
