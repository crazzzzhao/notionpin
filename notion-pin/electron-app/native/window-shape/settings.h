#import <AppKit/AppKit.h>

void ShowSettings(NSView* host, NSDictionary* initial, void (^send)(NSDictionary*, BOOL));
void UpdateSettings(NSView* host, NSDictionary* response);
void CloseSettings(NSView* host);
