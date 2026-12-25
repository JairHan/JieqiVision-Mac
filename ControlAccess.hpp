#pragma once
#import <ApplicationServices/ApplicationServices.h>
#import <Cocoa/Cocoa.h>
#include <atomic>

// 两种权限由当前应用进程自己查询。只在用户点「请求授权」时弹系统对话框。
// 不能因为系统设置有同名的一项就认定当前签名已得到授权。
static NSDictionary *accessState(){
    return @{@"accessibility":@(bool(AXIsProcessTrusted())),
             @"post":@(CGPreflightPostEventAccess()),
             @"path":NSBundle.mainBundle.bundlePath,
             @"version":NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"]?:@""};
}
static void requestControl(BOOL controlsOnly){
    if(!AXIsProcessTrusted()){
        AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)@{(__bridge NSString *)kAXTrustedCheckOptionPrompt:@YES});
    }else if(!controlsOnly&&!CGPreflightPostEventAccess()){
        CGRequestPostEventAccess();
    }
}

// 支持辅助功能动作的棋盘可以直接按下棋格，不需要移动鼠标。画布若没有独立棋格，
// 或命中菜单、整个画布、其他程序的窗口，均拒绝；绝不调用其父级的任意操作。
static AXUIElementRef copySquareControl(CGPoint pt,pid_t pid,CGFloat maxSize){
    if(pid<=0||!AXIsProcessTrusted())return nullptr;
    AXUIElementRef root=AXUIElementCreateApplication(pid),element=nullptr;
    AXUIElementSetMessagingTimeout(root,.25);
    AXError result=AXUIElementCopyElementAtPosition(root,pt.x,pt.y,&element);
    CFRelease(root);
    if(result!=kAXErrorSuccess||!element)return nullptr;
    AXUIElementSetMessagingTimeout(element,.25);
    pid_t owner=0;
    CFArrayRef supported=nullptr;
    CFTypeRef origin=nullptr,extent=nullptr,role=nullptr;
    CGPoint point{}; CGSize size{};
    bool ok=AXUIElementGetPid(element,&owner)==kAXErrorSuccess && owner==pid &&
        AXUIElementCopyAttributeValue(element,kAXRoleAttribute,&role)==kAXErrorSuccess &&
        (CFEqual(role,kAXButtonRole)||CFEqual(role,kAXCellRole)||CFEqual(role,kAXRadioButtonRole)) &&
        AXUIElementCopyActionNames(element,&supported)==kAXErrorSuccess &&
        CFArrayContainsValue(supported,CFRangeMake(0,CFArrayGetCount(supported)),kAXPressAction) &&
        AXUIElementCopyAttributeValue(element,kAXPositionAttribute,&origin)==kAXErrorSuccess &&
        AXUIElementCopyAttributeValue(element,kAXSizeAttribute,&extent)==kAXErrorSuccess &&
        CFGetTypeID(origin)==AXValueGetTypeID()&&CFGetTypeID(extent)==AXValueGetTypeID() &&
        AXValueGetValue((AXValueRef)origin,kAXValueTypeCGPoint,&point) &&
        AXValueGetValue((AXValueRef)extent,kAXValueTypeCGSize,&size) &&
        size.width>=7 && size.height>=7 && size.width<=maxSize && size.height<=maxSize &&
        CGRectContainsPoint(CGRectMake(point.x,point.y,size.width,size.height),pt);
    if(origin)CFRelease(origin); if(extent)CFRelease(extent); if(role)CFRelease(role); if(supported)CFRelease(supported);
    if(ok)return element;
    CFRelease(element);
    return nullptr;
}
static bool canPressSquares(const ClickPair& pair,pid_t pid,CGFloat maxSize){
    auto first=copySquareControl(pair.source,pid,maxSize);
    auto last=copySquareControl(pair.destination,pid,maxSize);
    const bool ok=first&&last&&!CFEqual(first,last);
    if(first)CFRelease(first); if(last)CFRelease(last);
    return ok;
}
static bool pressSquare(CGPoint pt,pid_t pid,CGFloat maxSize){
    auto e=copySquareControl(pt,pid,maxSize);
    if(!e)return false;
    auto result=AXUIElementPerformAction(e,kAXPressAction);
    CFRelease(e); return result==kAXErrorSuccess;
}

