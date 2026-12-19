#pragma once
#import <AppKit/AppKit.h>

// The local SDK can predate Liquid Glass. Both tab strips use the same
// runtime check and the same moving material on systems that provide it.
NSView* NopinNewGlassView(void);
NSView* NopinNewPillMaterial(void);
void NopinSetPillRadius(NSView* material, CGFloat radius);

@interface NopinTabLens : NSObject
@property(nonatomic, readonly) NSView* surface;
- (void)moveTo:(NSRect)rect animate:(BOOL)animate;
- (void)invalidate;
@end
