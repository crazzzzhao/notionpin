#pragma once
#import <AppKit/AppKit.h>

// Match .app-icon in the renderer. AppKit's point size alone gives each
// symbol a different bounding box, so centre its original aspect ratio.
static inline NSImage* NopinSymbol(NSString* name, NSString* label, NSColor* tint = nil) {
  constexpr CGFloat side = 16;
  NSImage* source = [NSImage imageWithSystemSymbolName:name accessibilityDescription:label];
  if (!source) return nil;
  NSFontWeight weight = ([name isEqual:@"checkmark"] || [name isEqual:@"chevron.up.chevron.down"])
      ? NSFontWeightSemibold : NSFontWeightRegular;
  NSImageSymbolConfiguration* config =
      [NSImageSymbolConfiguration configurationWithPointSize:side * 4 weight:weight];
  if (tint) {
    config = [config configurationByApplyingConfiguration:
        [NSImageSymbolConfiguration configurationWithPaletteColors:@[tint]]];
  }
  NSImage* symbol = [source imageWithSymbolConfiguration:config] ?: source;
  NSImage* image = [NSImage imageWithSize:NSMakeSize(side, side) flipped:NO drawingHandler:^BOOL(NSRect bounds) {
    NSSize size = symbol.size;
    CGFloat scale = NSWidth(bounds) / MAX(size.width, size.height);
    NSRect rect = NSInsetRect(bounds, (NSWidth(bounds) - size.width * scale) / 2,
                             (NSHeight(bounds) - size.height * scale) / 2);
    [symbol drawInRect:rect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1];
    return YES;
  }];
  [image setTemplate:tint == nil];
  image.accessibilityDescription = label;
  return image;
}
