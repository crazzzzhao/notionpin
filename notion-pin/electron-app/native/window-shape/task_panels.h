#import <AppKit/AppKit.h>

// Only one picker/sheet may own a window at a time. nil means unavailable;
// "cancel" is a completed interaction and must never reopen a web fallback.
void PresentTaskPanel(NSView* host, NSDictionary* request, void (^complete)(NSString*));
void DismissTaskPanel(NSView* host);
