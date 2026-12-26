#pragma once
#import <Carbon/Carbon.h>
#import <ApplicationServices/ApplicationServices.h>
#include <cmath>
#include <initializer_list>

// 系统选择器只给一个窗口。PID 和窗口编号必须同时匹配，避免同名窗口串用。
static CGRect selectedBounds(CGWindowID number, pid_t pid,bool visible) {
    if(!number || pid<=0)return CGRectZero;
    NSArray *items=CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionIncludingWindow,number));
    for(NSDictionary *desc in items){
        if([desc[(__bridge NSString *)kCGWindowNumber] unsignedIntValue]!=number ||
           [desc[(__bridge NSString *)kCGWindowOwnerPID] intValue]!=pid ||
           (visible&&![desc[(__bridge NSString *)kCGWindowIsOnscreen] boolValue]))continue;
        CGRect rect=CGRectZero;
        if(CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)desc[(__bridge NSString *)kCGWindowBounds],&rect))return rect;
    }
    return CGRectZero;
}
static CGRect visibleBounds(CGWindowID number,pid_t pid){return selectedBounds(number,pid,true);}

static bool insideSelectedWindow(CGPoint p,CGWindowID number) {
    // Quartz 从主屏左上角计量，AppKit 使用主屏左下角。负坐标的副屏同样适用。
    NSPoint pt=NSMakePoint(p.x,NSMaxY(NSScreen.screens.firstObject.frame)-p.y);
    return [NSWindow windowNumberAtPoint:pt belowWindowWithWindowNumber:0]==(NSInteger)number;
}
struct ClickPair {CGPoint source;CGPoint destination;};
static bool chessCoordinates(NSDictionary *frame,NSArray *fitted,NSString *uci,BOOL flipped,CGRect rect,ClickPair &out) {
    if(![uci isKindOfClass:NSString.class] || uci.length!=4 ||
       [uci rangeOfString:@"^[a-i][0-9][a-i][0-9]$" options:NSRegularExpressionSearch].location==NSNotFound ||
       ![fitted isKindOfClass:NSArray.class] || fitted.count!=4 || CGRectIsEmpty(rect))return false;
    NSArray *crop=frame[@"source"],*grid=frame[@"grid"];
    if(crop.count!=4||grid.count!=4)return false;
    for(id z in fitted)if(![z isKindOfClass:NSNumber.class]||!std::isfinite([z doubleValue]))return false;
    double width=[crop[2] doubleValue],height=[crop[3] doubleValue];
    if(width<=0||height<=0||fabs(width*rect.size.height/(height*rect.size.width)-1)>.018)return false;
    double x=[fitted[0] doubleValue],y=[fitted[1] doubleValue],dx=[fitted[2] doubleValue],dy=[fitted[3] doubleValue];
    double gx=[grid[0] doubleValue],gy=[grid[1] doubleValue],gw=[grid[2] doubleValue],gh=[grid[3] doubleValue];
    // 校正后的四角须与本帧检测框相符。仅接收引擎的 UCI 着法，不允许网页指定点击点。
    if(dx<8||dy<8||fabs(x-gx)>.46*dx||fabs(y-gy)>.46*dy||
       fabs(x+8*dx-gx-gw)>.53*dx||fabs(y+9*dy-gy-gh)>.53*dy)return false;
    x+=[crop[0] doubleValue];y+=[crop[1] doubleValue];
    if(x<0||y<0||x+8*dx>width||y+9*dy>height)return false;
    auto square=[&](int offset){
        int c=[uci characterAtIndex:offset]-'a';
        int r=9-([uci characterAtIndex:offset+1]-'0');
        if(flipped){c=8-c;r=9-r;}
        double u=x+c*dx,v=y+r*dy;
        // 普通象棋的四角模型还能给出轻微透视下每一处交点。只信任本次复核的原生坐标。
        if([frame[@"points"] count]==90){
            NSArray *point=frame[@"points"][r*9+c];
            double px=[point[0] doubleValue],py=[point[1] doubleValue];
            if(!std::isfinite(px)||!std::isfinite(py)||fabs(px-u)>.36*dx||fabs(py-v)>.36*dy)return CGPointMake(NAN,NAN);
            u=px;v=py;
        }
        return CGPointMake(rect.origin.x+u*rect.size.width/width,rect.origin.y+v*rect.size.height/height);
    };
    out={square(0),square(2)};
    return !CGPointEqualToPoint(out.source,out.destination)
        && CGRectContainsPoint(CGRectInset(rect,2,2),out.source)
        && CGRectContainsPoint(CGRectInset(rect,2,2),out.destination);
}

// 定向事件同时绑定窗口号和所属进程。屏幕坐标只参与换算，不移动指针，也不激活窗口。
// NSEvent 转成 CGEvent 时会按主屏高度翻转 y。这里传入相对窗口左上角的逻辑点，
// 保留窗口内坐标与窗口标识；再设置全局 location 会丢掉 AppKit 的局部命中信息。
static bool postWindowClick(CGPoint p,CGWindowID window,pid_t owner,CGRect expected) {
    if(!window||owner<=0||owner==getpid()||!NSThread.isMainThread||
       !CGRectEqualToRect(visibleBounds(window,owner),expected)||
       !CGRectContainsPoint(CGRectInset(expected,1,1),p)||!CGPreflightPostEventAccess())return false;
    NSScreen *main=NSScreen.screens.firstObject;
    if(!main)return false;
    NSPoint local=NSMakePoint(p.x-expected.origin.x,NSMaxY(main.frame)-(p.y-expected.origin.y));
    const double start=NSProcessInfo.processInfo.systemUptime;
    auto make=[&](bool down)->CGEventRef {
        NSEvent *event=[NSEvent mouseEventWithType:down?NSEventTypeLeftMouseDown:NSEventTypeLeftMouseUp
            location:local modifierFlags:0 timestamp:start+(down?0:.042)
            windowNumber:window context:nil eventNumber:0 clickCount:1 pressure:down?1:0];
        if(!event.CGEvent || event.windowNumber!=window)return nullptr;
        CGEventRef copy=CGEventCreateCopy(event.CGEvent);
        if(copy){
            CGEventSetFlags(copy,0);
            CGEventSetIntegerValueField(copy,kCGMouseEventClickState,1);
        }
        return copy;
    };
    CGEventRef down=make(true),up=make(false);
    if(!down||!up){if(down)CFRelease(down);if(up)CFRelease(up);return false;}
    CGEventPostToPid(owner,down);
    CFRelease(down);
    // 急停只撤销尚未开始的点。已按下的点必须向同一个窗口松开，防止留下按住状态。
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,42*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        if(!CGRectIsEmpty(selectedBounds(window,owner,false)))CGEventPostToPid(owner,up);
        CFRelease(up);
    });
    return true;
}

// 只有用户明确选择兼容鼠标时才向全局输入流投递。定向投递失败绝不改走这条路径。
static bool postClick(CGPoint pt) {
    CGEventRef down=CGEventCreateMouseEvent(NULL,kCGEventLeftMouseDown,pt,kCGMouseButtonLeft);
    CGEventRef up=CGEventCreateMouseEvent(NULL,kCGEventLeftMouseUp,pt,kCGMouseButtonLeft);
    if(!down||!up){if(down)CFRelease(down);if(up)CFRelease(up);return false;}
    for(CGEventRef e:{down,up}){
        CGEventSetFlags(e,0);
        CGEventSetIntegerValueField(e,kCGMouseEventClickState,1);
    }
    CGEventPost(kCGHIDEventTap,down);
    CFRelease(down);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,42*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        CGEventPost(kCGHIDEventTap,up);CFRelease(up);
    });
    return true;
}
static const UInt32 panicID=0x4a51494d;
static OSStatus receiveHotkey(EventHandlerCallRef,EventRef event,void *ctx) {
    EventHotKeyID key={};
    if(GetEventParameter(event,kEventParamDirectObject,typeEventHotKeyID,NULL,sizeof(key),NULL,&key)!=noErr ||
        key.signature!=panicID||key.id!=1)return eventNotHandledErr;
    [[NSNotificationCenter defaultCenter] postNotificationName:@"JieQiEmergencyStop" object:nil];
    return noErr;
}
