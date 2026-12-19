#pragma once
#import <AppKit/AppKit.h>

@interface NopinOrb : NSView
- (instancetype)initWithFrame:(NSRect)frame artwork:(NSDictionary*)artwork;
- (void)feedback:(NSInteger)state;
@end
