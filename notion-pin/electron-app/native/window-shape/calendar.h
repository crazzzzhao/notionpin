#pragma once
#import <AppKit/AppKit.h>

@interface NopinCalendar : NSView
@property(nonatomic, weak) NSPopover* popover;
- (instancetype)initWithDay:(NSString*)day complete:(void (^)(NSString*))complete;
@end
