#import <WebKit/WebKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <CoreImage/CoreImage.h>
#include "Scan.hpp"
#include "SampleStore.hpp"
#include "MoveControl.hpp"
#import <QuartzCore/QuartzCore.h>
#include <atomic>
static NSString *resource(NSString *name){return [NSBundle.mainBundle.resourcePath stringByAppendingPathComponent:name];}
static void asyncMain(dispatch_block_t b){dispatch_async(dispatch_get_main_queue(),b);}
static NSString *json(id payload){
    NSData *d=[NSJSONSerialization dataWithJSONObject:payload options:NSJSONWritingFragmentsAllowed error:nil];
    return [[NSString alloc]initWithData:d encoding:NSUTF8StringEncoding]?:@"null";
}
static NSString *dataURL(CGImageRef img){
    NSBitmapImageRep *b=[[NSBitmapImageRep alloc]initWithCGImage:img];
    NSData *bytes=[b representationUsingType:NSBitmapImageFileTypeJPEG properties:@{NSImageCompressionFactor:@.88}];
    return [@"data:image/jpeg;base64," stringByAppendingString:[bytes base64EncodedStringWithOptions:0]];
}
typedef void (^Reply)(id,NSString *);
@interface JieApp : NSObject<NSApplicationDelegate,WKScriptMessageHandlerWithReply,WKNavigationDelegate,WKUIDelegate,SCContentSharingPickerObserver,SCStreamOutput,SCStreamDelegate,NSWindowDelegate>{
    NSWindow *window;
    WKWebView *web;
    NSTask *engine;
    NSPipe *pipeIn,*pipeOut;
    NSMutableData *pending;
    SCStream *stream;
    dispatch_queue_t inference;
    CIContext *ci;
    CGImageRef latest;
    CGRect manual;
    std::unique_ptr<Detector> detector;
    BoardCache cache;
    std::atomic<int> version;
    BOOL busy,paused,changed;
    int repeats;
    NSTimer *timer;
    NSString *source;
    CGWindowID mirrorID;
    pid_t mirrorPID;
    SCContentFilter *mirrorFilter;
    SCStreamConfiguration *mirrorConfig;
    EventHotKeyRef panicKey;
    EventHandlerRef panicHandler;
    NSString *armedKey,*mySide,*lastFen,*lastBest,*postedFen,*verifiedKey;
    NSDictionary *verifiedFrame;
    CGRect verifiedBounds;
    double verifiedTime;
    BOOL acceptingBest;
    dispatch_queue_t sampleQueue;
    NSMutableArray *sampleFrames,*recentSamples;
    NSUInteger sampleIndex,sampleCount,sampleEpoch;
    uint64_t sampleBytes,archiveBytes;
    NSUInteger archiveCount;
    BOOL autoFull,manualFull;
    CFTimeInterval lastFailureTime;
    BOOL collecting,sampleWriting;
    CFTimeInterval lastSampleTime;
    NSString *sampleNotice;
}
@end
@implementation JieApp
#include "MoveDriver.inc"
#include "BoardSamples.inc"
-(void)applicationDidFinishLaunching:(NSNotification *)note {
    version=0;
    [self startSamples];
    EventTypeSpec keyEvent={kEventClassKeyboard,kEventHotKeyPressed};
    InstallApplicationEventHandler(&receiveHotkey,1,&keyEvent,NULL,&panicHandler);
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(panic:) name:@"JieQiEmergencyStop" object:nil];
    for(NSString *name in @[NSWorkspaceWillSleepNotification,NSWorkspaceScreensDidSleepNotification,NSWorkspaceSessionDidResignActiveNotification])
        [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(interrupt:) name:name object:nil];
    inference=dispatch_queue_create("local.jieqi.vision",DISPATCH_QUEUE_SERIAL);
    ci=[CIContext contextWithOptions:@{kCIContextCacheIntermediates:@NO}];
    NSMenu *bar=[NSMenu new];
    NSMenuItem *root=[bar addItemWithTitle:@"揭棋" action:nil keyEquivalent:@""];
    NSMenu *appMenu=[NSMenu new];root.submenu=appMenu;
    [appMenu addItemWithTitle:@"关于揭棋识别" action:@selector(about:) keyEquivalent:@""];
    [appMenu addItemWithTitle:@"打开原版 JieqiBox" action:@selector(original:) keyEquivalent:@""];
    [appMenu addItem:[NSMenuItem separatorItem]];
    [appMenu addItemWithTitle:@"隐藏" action:@selector(hide:) keyEquivalent:@"h"];
    [appMenu addItemWithTitle:@"退出" action:@selector(terminate:) keyEquivalent:@"q"];
    NSMenu *edit=[[NSMenu alloc]initWithTitle:@"编辑"];
    [bar addItemWithTitle:@"编辑" action:nil keyEquivalent:@""].submenu=edit;
    [edit addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"复制" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    NSMenu *capture=[[NSMenu alloc]initWithTitle:@"识别"];
    [bar addItemWithTitle:@"识别" action:nil keyEquivalent:@""].submenu=capture;
    [capture addItemWithTitle:@"选择游戏或投屏窗口…" action:@selector(pick:) keyEquivalent:@"l"];
    [capture addItemWithTitle:@"打开棋盘图片…" action:@selector(openImage:) keyEquivalent:@"o"];
    [capture addItemWithTitle:@"识别剪贴板图片" action:@selector(pasteImage:) keyEquivalent:@"i"];
    [capture addItemWithTitle:@"停止识别" action:@selector(endScan:) keyEquivalent:@"."];
    NSApp.mainMenu=bar;
    NSRect f=NSScreen.mainScreen.visibleFrame;
    window=[[NSWindow alloc]initWithContentRect:NSMakeRect(0,0,MIN(1140.,f.size.width-52),MIN(820.,f.size.height-75))
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable|NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    window.title=@"JieqiBox  ·  揭棋识别";
    window.minSize=NSMakeSize(865,640);
    window.releasedWhenClosed=NO;
    window.delegate=self;
    [window center];
    [window setFrameAutosaveName:@"JieqiVisionMain"];
    WKWebViewConfiguration *cfg=[WKWebViewConfiguration new];
    // 在游戏窗口获得焦点时仍要处理落子事件，禁止 WebKit 暂停后台页面的消息调度。
    cfg.preferences.inactiveSchedulingPolicy=WKInactiveSchedulingPolicyNone;
    [cfg.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:@"native"];
    web=[[WKWebView alloc]initWithFrame:window.contentView.bounds configuration:cfg];
    web.navigationDelegate=self;
    web.UIDelegate=self;
    window.contentView=web;
    [web loadFileURL:[NSURL fileURLWithPath:resource(@"www/index.html")] allowingReadAccessToURL:[NSURL fileURLWithPath:resource(@"www")]];
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [SCContentSharingPicker.sharedPicker addObserver:self];
    timer=[NSTimer scheduledTimerWithTimeInterval:.23 target:self selector:@selector(scan) userInfo:nil repeats:YES];
}
-(void)about:(id)sender {
    NSAlert *a=[NSAlert new];a.messageText=@"JieqiBox · 揭棋识别";
    a.informativeText=@"本地集成版 1.3.1  ·  Apple Silicon\n界面  JieqiBox 0.7.2 / Velithia\n识别  JieqiModels / jieqi_ai / ONNX Runtime\n引擎  PikaJieQi（经典评估）\n\n仅在手动开启自动走棋后点击选中的投屏窗口。⌃⌥. 可紧急停止。";
    [a runModal];
}
-(void)original:(id)sender { [NSWorkspace.sharedWorkspace openURL:[NSURL fileURLWithPath:@"/Applications/JieqiBox.app"]]; }
-(BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app{return YES;}
-(void)applicationWillTerminate:(NSNotification*)n {
    if(panicHandler)RemoveEventHandler(panicHandler);
    [timer invalidate];[self endScan:nil];[self killEngine];
    [SCContentSharingPicker.sharedPicker removeObserver:self];
}
-(void)webView:(WKWebView*)v decidePolicyForNavigationAction:(WKNavigationAction *)nav decisionHandler:(void (^)(WKNavigationActionPolicy))done {
    NSURL *url=nav.request.URL;
    BOOL own=url.isFileURL&&[url.path isEqualToString:resource(@"www/index.html")];
    if(!own && nav.navigationType==WKNavigationTypeLinkActivated && [url.scheme isEqualToString:@"https"]) [NSWorkspace.sharedWorkspace openURL:url];
    done(own?WKNavigationActionPolicyAllow:WKNavigationActionPolicyCancel);
}
-(void)webView:(WKWebView*)v runJavaScriptAlertPanelWithMessage:(NSString*)msg initiatedByFrame:(WKFrameInfo*)info completionHandler:(void (^)(void))done {
    NSAlert *a=[NSAlert new];a.messageText=msg;[a runModal];done();
}
-(void)webView:(WKWebView*)v runJavaScriptConfirmPanelWithMessage:(NSString*)msg initiatedByFrame:(WKFrameInfo*)info completionHandler:(void (^)(BOOL))done{
    NSAlert *a=[NSAlert new];a.messageText=msg;[a addButtonWithTitle:@"确定"];[a addButtonWithTitle:@"取消"];done([a runModal]==NSAlertFirstButtonReturn);
}
-(void)webView:(WKWebView*)v runOpenPanelWithParameters:(WKOpenPanelParameters*)parameters initiatedByFrame:(WKFrameInfo*)info completionHandler:(void (^)(NSArray<NSURL *> *))done {
    NSOpenPanel *p=[NSOpenPanel openPanel];[p beginSheetModalForWindow:window completionHandler:^(NSModalResponse r){done(r==NSModalResponseOK?p.URLs:nil);}];
}
-(void)emit:(NSString *)name value:(id)data {
    [web evaluateJavaScript:[NSString stringWithFormat:@"window.%@ && window.%@(%@)",name,name,json(data)] completionHandler:nil];
}
-(void)killEngine {
    [self cancelMove:@"引擎已退出"];lastBest=nil;lastFen=nil;acceptingBest=NO;
    pipeOut.fileHandleForReading.readabilityHandler=nil;
    if (engine.running) [engine terminate];
    pipeIn=nil;pipeOut=nil;engine=nil;
}
-(NSString *)launchEngine {
    [self killEngine];
    // 同一份 ARM64 揭棋引擎随应用携带，不依赖终端环境变量或网络。
    engine=[NSTask new];engine.executableURL=[NSURL fileURLWithPath:[NSBundle.mainBundle.bundlePath stringByAppendingPathComponent:@"Contents/MacOS/PikaJieQi"]];
    engine.currentDirectoryURL=[engine.executableURL URLByDeletingLastPathComponent];
    pipeIn=[NSPipe pipe];pipeOut=[NSPipe pipe];pending=[NSMutableData data];
    engine.standardInput=pipeIn;engine.standardOutput=pipeOut;engine.standardError=NSFileHandle.fileHandleWithNullDevice;
    __weak JieApp *weak=self;
    pipeOut.fileHandleForReading.readabilityHandler=^(NSFileHandle *fd){
        NSData *bytes=fd.availableData;
        if(!bytes.length)fd.readabilityHandler=nil;
        asyncMain(^{[weak receive:bytes from:fd];});
    };
    NSError *err=nil;
    if(![engine launchAndReturnError:&err])return err.localizedDescription;
    return nil;
}
-(void)receive:(NSData*)bytes from:(NSFileHandle*)fd {
    if(fd!=pipeOut.fileHandleForReading)return;
    if(!bytes.length){[self cancelMove:@"引擎已退出"];[self emit:@"onPikaExit" value:@1];return;}
    [pending appendData:bytes];
    // UCI 的一行可能跨越多次管道读取，完整切分后再交给界面。
    const char *p=(const char *)pending.bytes;
    NSUInteger start=0;
    for(NSUInteger i=0;i<pending.length;i++){
        if(p[i]!='\n')continue;
        NSString *line=[[NSString alloc]initWithBytes:p+start length:i-start encoding:NSUTF8StringEncoding];start=i+1;
        if([line hasPrefix:@"bestmove "] && acceptingBest){
            lastBest=[line componentsSeparatedByString:@" "][1];acceptingBest=NO;
        }
        if(line.length && ![line hasPrefix:@"option name Debug Log File "] && ![line hasPrefix:@"option name EvalFile "]) [self emit:@"onPikaLine" value:line];
    }
    if(start)[pending replaceBytesInRange:NSMakeRange(0,start) withBytes:NULL length:0];
}
-(void)status:(NSString*)state message:(NSString*)msg {
    [self emit:@"onScanStatus" value:@{@"state":state,@"message":msg?:@"",@"label":source?:@""}];
}
-(void)pick:(id)sender {
    [self cancelMove:@"正在切换窗口"];
    SCContentSharingPicker *picker=SCContentSharingPicker.sharedPicker;
    SCContentSharingPickerConfiguration *config=[SCContentSharingPickerConfiguration new];
    config.allowedPickerModes=SCContentSharingPickerModeSingleWindow;
    config.excludedWindowIDs=@[@(window.windowNumber)];
    config.allowsChangingSelectedContent=NO;
    picker.defaultConfiguration=config;picker.active=YES;
    [picker presentPickerUsingContentStyle:SCShareableContentStyleWindow];
}
-(void)contentSharingPicker:(SCContentSharingPicker *)picker didUpdateWithFilter:(SCContentFilter *)filter forStream:(SCStream *)s {
    asyncMain(^{[self begin:filter];});
}
-(void)contentSharingPicker:(SCContentSharingPicker *)picker didCancelForStream:(SCStream *)s {
    asyncMain(^{if(!self->stream)picker.active=NO;});
}
-(void)contentSharingPickerStartDidFailWithError:(NSError *)err {
    asyncMain(^{[self status:@"warning" message:err.localizedDescription];});
}
-(void)endScan:(id)sender {
    [self resetSamples];
    [self cancelMove:@"共享结束"];
    mirrorID=0;mirrorPID=0;mirrorFilter=nil;mirrorConfig=nil;
    ++version; SCStream *old=stream;stream=nil;
    [old stopCaptureWithCompletionHandler:nil];
    SCContentSharingPicker.sharedPicker.active=NO;
    if(latest){CGImageRelease(latest);latest=NULL;}
    changed=NO;repeats=0;paused=NO;manual=CGRectZero;source=nil;
    [self status:@"off" message:@""];
}
-(void)begin:(SCContentFilter*)filter {
    [self resetSamples];
    [self cancelMove:@"已切换窗口"];
    // 系统选择器只授权一个窗口，不读取整个桌面。
    if(filter.style!=SCShareableContentStyleWindow){[self status:@"warning" message:@"请选择单个窗口"];return;}
    ++version;
    if(stream)[stream stopCaptureWithCompletionHandler:nil];
    if(latest){CGImageRelease(latest);latest=NULL;}
    changed=NO;paused=NO;manual=CGRectZero;repeats=0;
    source=@"已选窗口";
    mirrorID=0;mirrorPID=0;mirrorFilter=filter;
    if(@available(macOS 15.2,*)){
        SCWindow *selected=filter.includedWindows.firstObject;
        source=selected.owningApplication.applicationName?:source;
        if(filter.includedWindows.count==1){
            mirrorID=selected.windowID;
            mirrorPID=selected.owningApplication.processID;
        }
    }
    NSSize size=filter.contentRect.size;
    double scale=MIN(MAX(1.,filter.pointPixelScale),1800./MAX(1.,MAX(size.width,size.height)));
    SCStreamConfiguration *cfg=[SCStreamConfiguration new];
    cfg.width=MAX(2,((int)(size.width*scale))&~1);
    cfg.height=MAX(2,((int)(size.height*scale))&~1);
    cfg.minimumFrameInterval=CMTimeMake(1,6);
    cfg.queueDepth=3;cfg.showsCursor=NO;cfg.capturesAudio=NO;
    cfg.ignoreShadowsSingleWindow=YES;cfg.pixelFormat=kCVPixelFormatType_32BGRA;
    cfg.preservesAspectRatio=YES;mirrorConfig=cfg;
    stream=[[SCStream alloc]initWithFilter:filter configuration:cfg delegate:self];
    SCStream *active=stream;
    NSError *e=nil;
    if(![active addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:dispatch_get_main_queue() error:&e]){
        [self endScan:nil];[self status:@"warning" message:e.localizedDescription];return;
    }
    [self status:@"live" message:@"正在定位棋盘…"];
    [active startCaptureWithCompletionHandler:^(NSError *err){
        if(err)asyncMain(^{if(active==self->stream){[self endScan:nil];[self status:@"warning" message:err.localizedDescription];}});
    }];
}
-(void)stream:(SCStream*)s didStopWithError:(NSError*)e {
    asyncMain(^{if(s==self->stream){[self endScan:nil];[self status:@"warning" message:@"共享已结束，请重新选择窗口"];}});
}
-(void)stream:(SCStream*)s didOutputSampleBuffer:(CMSampleBufferRef)sampleBuffer ofType:(SCStreamOutputType)type {
    if(s!=stream || type!=SCStreamOutputTypeScreen)return;
    auto arr=(__bridge NSArray *)CMSampleBufferGetSampleAttachmentsArray(sampleBuffer,false);
    NSInteger status=[arr.firstObject[SCStreamFrameInfoStatus] integerValue];
    if(status==SCFrameStatusBlank || status==SCFrameStatusSuspended){
        if(latest){CGImageRelease(latest);latest=NULL;}
        [self resetSamples];
        [self cancelMove:@"窗口暂停或不可见"];
        if(!paused)[self status:@"warning" message:@"窗口画面不可用，请恢复窗口或检查投屏"];
        ++version;return;
    }
    if(status!=SCFrameStatusComplete && status!=SCFrameStatusStarted)return;
    CVPixelBufferRef px=CMSampleBufferGetImageBuffer(sampleBuffer);if(!px)return;
    CIImage *src=[CIImage imageWithCVPixelBuffer:px];
    CGImageRef image=[ci createCGImage:src fromRect:src.extent];
    if(!image)return;
    if(latest)CGImageRelease(latest);
    latest=image;changed=YES;repeats=1;
}
// 静止窗口可能不再送帧。连续识别失败后，仅向已选窗口补取一帧并绕过旧缓存。
-(void)retryScan {
    if(!stream || paused || !latest || !mirrorFilter || !mirrorConfig)return;
    int token=version.load();
    CGImageRef previous=CGImageRetain(latest);
    [SCScreenshotManager captureImageWithFilter:mirrorFilter configuration:mirrorConfig completionHandler:^(CGImageRef img,NSError *err){
        CGImageRef fresh=img && !err ? CGImageRetain(img) : nullptr;
        asyncMain(^{
            // 如果共享流已更新，优先使用更新的画面。换窗口、暂停或框选后丢弃迟到的回调。
            if(token==self->version.load() && self->stream && !self->paused && self->latest){
                if(fresh && previous==self->latest){
                    CGImageRelease(self->latest);
                    self->latest=CGImageRetain(fresh);
                }
                ++self->version;
                self->changed=YES;self->repeats=1;
                [self scan];
            }
            if(fresh)CGImageRelease(fresh);
            CGImageRelease(previous);
        });
    }];
}
-(void)scan {
    if(paused || busy || !latest || (!changed && repeats<=0))return;
    if(!changed)--repeats;
    changed=NO;busy=YES;
    int token=version.load(); CGRect region=manual; BOOL live=(stream!=nil);
    CGImageRef image=CGImageRetain(latest);
    dispatch_async(inference,^{
        @autoreleasepool {
            NSDictionary *frame;
            try {
                if(!self->detector) self->detector=std::make_unique<Detector>(resource(@"jieqi.onnx").fileSystemRepresentation,resource(@"classifier.onnx").fileSystemRepresentation,resource(@"pieces.onnx").fileSystemRepresentation);
                double now=CACurrentMediaTime();
                frame=live?self->cache.reuse(image,token,now):nil;
                if(!frame){
                    frame=scanFrame(*self->detector,image,region);
                    if(live)self->cache.save(image,frame,token,now);
                }
            } catch(const std::exception &e) {frame=@{@"error":@"识别模块加载失败，请检查模型文件"};NSLog(@"%s",e.what());}
            asyncMain(^{
                self->busy=NO;
                if(token==self->version.load() && !self->paused)
                    [self emit:@"onScanBoxes" value:[self registerSample:frame image:image]];
                CGImageRelease(image);
            });
        }
    });
}
-(void)photo:(NSImage*)picture {
    CGImageRef cg=[picture CGImageForProposedRect:nil context:nil hints:nil];
    if(!cg){[self status:@"warning" message:@"没有可识别的图片"];return;}
    [self endScan:nil];source=@"图片";latest=CGImageRetain(cg);changed=YES;
    [self status:@"image" message:@"正在识别图片…"];[self scan];
}
-(void)openImage:(id)sender {
    NSOpenPanel *p=[NSOpenPanel openPanel];p.allowedContentTypes=@[UTTypeImage];
    [p beginSheetModalForWindow:window completionHandler:^(NSModalResponse r){
        if(r==NSModalResponseOK)[self photo:[[NSImage alloc]initWithContentsOfURL:p.URL]];
    }];
}
-(void)pasteImage:(id)sender {[self photo:[[NSImage alloc]initWithPasteboard:NSPasteboard.generalPasteboard]];}
-(void)userContentController:(WKUserContentController*)ctl didReceiveScriptMessage:(WKScriptMessage*)m replyHandler:(Reply)reply {
    if(!m.frameInfo.mainFrame || ![m.frameInfo.request.URL isFileURL] || ![m.body isKindOfClass:NSDictionary.class]){reply(nil,@"不支持的来源");return;}
    NSDictionary *a=m.body;NSString *op=a[@"op"];
    if([op isEqual:@"samples"]){
        if(a[@"enabled"]){
            collecting=[a[@"enabled"] boolValue];
            [NSUserDefaults.standardUserDefaults setBool:collecting forKey:@"CollectBoardSamples"];
            sampleNotice=@"";
            if(collecting){changed=YES;repeats=1;}
        }
        if(!sampleWriting)[self countSamples];
        reply([self sampleStatus],nil);return;
    }
    if([op isEqual:@"sample"]){reply(@([self writeSample:a manual:[a[@"manual"] boolValue]]),nil);return;}
    if([op isEqual:@"showSamples"]||[op isEqual:@"showArchive"]){
        NSURL *dir=[self samplesDirectory];
        if([op isEqual:@"showArchive"])dir=SampleStore::archive(dir);
        [NSFileManager.defaultManager createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions:@0700} error:nil];
        [NSWorkspace.sharedWorkspace openURL:dir];reply(@YES,nil);return;
    }
    if([op isEqual:@"arm"]){[self arm:a reply:reply];return;}
    if([op isEqual:@"disarm"]){[self cancelMove:nil];reply(@YES,nil);return;}
    if([op isEqual:@"recheck"]){[self recheck:a reply:reply];return;}
    if([op isEqual:@"play"]){[self play:a reply:reply];return;}
    if([op isEqual:@"privacy"]){
        [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:@"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"]];
        reply(@YES,nil);return;
    }
    if([op isEqual:@"start"]){reply(@YES,[self launchEngine]);return;}
    if([op isEqual:@"stop"])[self killEngine];
    else if([op isEqual:@"send"]){
        NSString *cmd=a[@"text"];
        if(!engine.running || ![cmd isKindOfClass:NSString.class] || cmd.length>65536 || [cmd rangeOfCharacterFromSet:NSCharacterSet.newlineCharacterSet].location!=NSNotFound ||
            [cmd rangeOfString:@"^(uci|ucinewgame|isready|quit|go|stop|position|setoption|ponderhit|banmoves)( |$)" options:NSRegularExpressionSearch].location==NSNotFound ||
            [cmd rangeOfString:@"^setoption +name +(Debug Log File|EvalFile)" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].location!=NSNotFound){
            reply(nil,@"无效引擎指令");return;
        }
        if([cmd hasPrefix:@"position fen "]){
            lastFen=[cmd substringFromIndex:13];lastBest=nil;acceptingBest=NO;
        }else if([cmd hasPrefix:@"go "]){
            acceptingBest=YES;lastBest=nil;
        }else if([cmd isEqual:@"stop"] || [cmd isEqual:@"ucinewgame"] || [cmd isEqual:@"quit"]){
            acceptingBest=NO;lastBest=nil;
        }
        @try{[pipeIn.fileHandleForWriting writeData:[[cmd stringByAppendingString:@"\n"] dataUsingEncoding:NSUTF8StringEncoding]];}
        @catch(NSException *e){reply(nil,@"引擎已停止");return;}
    } else if([op isEqual:@"copy"]){
        [NSPasteboard.generalPasteboard clearContents];[NSPasteboard.generalPasteboard setString:a[@"text"] forType:NSPasteboardTypeString];
    } else if([op isEqual:@"paste"]){reply([NSPasteboard.generalPasteboard stringForType:NSPasteboardTypeString]?:@"",nil);return;}
    else if([op isEqual:@"pick"])[self pick:nil];
    else if([op isEqual:@"photo"])[self openImage:nil];
    else if([op isEqual:@"clip"])[self pasteImage:nil];
    else if([op isEqual:@"end"])[self endScan:nil];
    else if([op isEqual:@"retry"])[self retryScan];
    else if([op isEqual:@"pause"]){
        [self cancelMove:@"已暂停自动走棋"];
        paused=[a[@"value"] boolValue];++version;
        if(!paused){changed=YES;repeats=1;}
    } else if([op isEqual:@"preview"]){
        if(!latest){reply(nil,@"还没收到画面");return;}
        reply(dataURL(latest),nil);return;
    } else if([op isEqual:@"region"]){
        [self cancelMove:@"识别区域已改变"];
        NSArray *q=a[@"rect"];
        if(q.count==4) manual=CGRectMake([q[0] doubleValue],[q[1] doubleValue],[q[2] doubleValue],[q[3] doubleValue]);
        else manual=CGRectZero;
        ++version;paused=NO;changed=YES;repeats=stream?1:0;
    } else if([op isEqual:@"save"]){
        NSSavePanel *p=[NSSavePanel savePanel];p.nameFieldStringValue=a[@"name"];
        [p beginSheetModalForWindow:window completionHandler:^(NSModalResponse r){
            if(r!=NSModalResponseOK){reply(@"",nil);return;}
            NSString *text=a[@"text"];
            NSData *data=[a[@"png"] boolValue]?[[NSData alloc]initWithBase64EncodedString:[text componentsSeparatedByString:@","].lastObject options:0]:[text dataUsingEncoding:NSUTF8StringEncoding];
            NSError *err=nil;
            if([data writeToURL:p.URL options:NSDataWritingAtomic error:&err])reply(p.URL.path,nil);
            else reply(nil,err.localizedDescription?:@"无法写入文件");
        }];
        return;
    } else if([op isEqual:@"url"]){
        NSURL *u=[NSURL URLWithString:a[@"url"]];if([u.scheme isEqual:@"https"])[NSWorkspace.sharedWorkspace openURL:u];
    }
    reply(@YES,nil);
}
@end
int main(int argc, const char *argv[]){
    @autoreleasepool{
        NSApplication *a=NSApplication.sharedApplication;
        JieApp *d=[JieApp new];a.delegate=d;
        [a setActivationPolicy:NSApplicationActivationPolicyRegular];
        [a run];
    }
    return 0;
}
