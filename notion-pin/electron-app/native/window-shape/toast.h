#pragma once
#import <AppKit/AppKit.h>

@interface NopinToast : NSView
- (BOOL)presentIn:(NSView*)host request:(NSDictionary*)request;
- (void)dismiss;
@end
