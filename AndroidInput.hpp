#pragma once
#import <Cocoa/Cocoa.h>
#include <atomic>

// 安卓反控只用用户已安装的 adb。禁止任意命令、自动配对、无线发现或向手机安装组件。
// 仅在明确选择设备后读取一张临时屏幕图，验证与投屏的棋盘完全一致；不加入样本。
namespace AndroidInput {
static NSString *tool(){
    for(NSString *file in @[@"/opt/homebrew/bin/adb",@"/usr/local/bin/adb",[@"~/Library/Android/sdk/platform-tools/adb" stringByExpandingTildeInPath]])
        if([NSFileManager.defaultManager isExecutableFileAtPath:file])return file;
    return nil;
}
static NSData *invoke(NSArray<NSString*> *arguments,NSInteger seconds){
    NSString *exe=tool(); if(!exe)return nil;
    NSTask *task=[NSTask new];task.executableURL=[NSURL fileURLWithPath:exe];
    task.arguments=arguments;
    NSPipe *output=[NSPipe pipe];
    task.standardOutput=output;
    task.standardError=NSFileHandle.fileHandleWithNullDevice;
    task.standardInput=NSFileHandle.fileHandleWithNullDevice;
    NSError *error=nil;
    if(![task launchAndReturnError:&error])return nil;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,seconds*NSEC_PER_SEC),dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^{
        if(task.running)[task terminate];
    });
    NSMutableData *bytes=[NSMutableData data];
    @try{
        for(;;){
            NSData *chunk=[output.fileHandleForReading readDataOfLength:65536];
            if(!chunk.length)break;
            if(bytes.length+chunk.length>24*1024*1024){[task terminate];return nil;}
            [bytes appendData:chunk];
        }
        [task waitUntilExit];
        return task.terminationStatus==0?bytes:nil;
    }@catch(NSException *e){if(task.running)[task terminate];return nil;}
}
static NSString *string(NSArray *args,NSInteger timeout){
    NSData *data=invoke(args,timeout);
    return data?[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding]:nil;
}
static bool validID(NSString *serial){
    return [serial isKindOfClass:NSString.class]&&serial.length>0&&serial.length<=160&&
       [serial rangeOfString:@"^[A-Za-z0-9][A-Za-z0-9._:-]*$" options:NSRegularExpressionSearch].location==0;
}
static NSArray *connected(){
    NSMutableArray *devices=[NSMutableArray array];
    for(NSString *line in [string(@[@"devices",@"-l"],6) componentsSeparatedByString:@"\n"]){
        NSArray *fields=[[line componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceCharacterSet] filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"length > 0"]];
        if(fields.count<2||![fields[1] isEqual:@"device"]||!validID(fields[0]))continue;
        NSString *model=@"Android";
        for(NSString *s in fields)if([s hasPrefix:@"model:"])model=[s substringFromIndex:6];
        [devices addObject:@{@"serial":fields[0],@"model":model}];
    }
    return devices;
}
// 用前台窗口标识绑定一次授权，回到桌面、切应用或出现弹窗都应停止发送。
static NSString *focus(NSString *serial){
    if(!validID(serial))return nil;
    for(NSString *section in @[@"windows",@"displays"]){
    NSString *out=string(@[@"-s",serial,@"shell",@"dumpsys",@"window",section],3);
    for(NSString *line in [out componentsSeparatedByString:@"\n"]){
        NSString *v=[line stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        if(![v hasPrefix:@"mCurrentFocus=Window{"]||![v containsString:@"/"])continue;
        if([v containsString:@"com.android.systemui"]||[v containsString:@"com.android.settings"]||[v containsString:@"launcher/"])return nil;
        return v;
    }
    }
    return nil;
}
static CGImageRef copyScreenshot(NSString *serial,NSString *window){
    if(!window||![focus(serial) isEqual:window])return nullptr;
    NSData *png=invoke(@[@"-s",serial,@"exec-out",@"screencap",@"-p"],4);
    if(!png||png.length<32)return nullptr;
    CGDataProviderRef data=CGDataProviderCreateWithCFData((__bridge CFDataRef)png);
    if(!data)return nullptr;
    CGImageRef image=CGImageCreateWithPNGDataProvider(data,NULL,true,kCGRenderingIntentDefault);
    CGDataProviderRelease(data);
    if(image && (CGImageGetWidth(image)<200||CGImageGetHeight(image)<200||CGImageGetWidth(image)>5400||CGImageGetHeight(image)>5400)){
        CGImageRelease(image);return nullptr;
    }
    return image;
}
static bool tap(NSString *serial,CGPoint point){
    if(!validID(serial)||!std::isfinite(point.x)||!std::isfinite(point.y)||point.x<1||point.y<1||point.x>=5400||point.y>=5400)return false;
    return invoke(@[@"-s",serial,@"shell",@"input",@"tap",@(lround(point.x)).stringValue,@(lround(point.y)).stringValue],2)!=nil;
}
}
