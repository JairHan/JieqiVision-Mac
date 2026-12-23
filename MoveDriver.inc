// 仅在开关开启期间注册独立的紧急停止热键。不监听普通按键。
-(void)cancelMove:(NSString*)reason {
    BOOL wasArmed=armedKey!=nil;
    armedKey=nil;verifiedKey=nil;verifiedFrame=nil;postedFen=nil;
    if(panicKey){UnregisterEventHotKey(panicKey);panicKey=NULL;}
    if(wasArmed && reason.length)[self emit:@"onMoveDisabled" value:reason];
}
-(void)panic:(NSNotification*)n { [self cancelMove:@"已紧急停止"]; }
-(void)interrupt:(NSNotification*)n { [self cancelMove:@"屏幕状态改变，自动走棋已关闭"]; }
-(NSString*)ensureWindow:(CGRect)bounds taps:(ClickPair)pair {
    if(!armedKey || !stream || paused || !latest || !engine.running)return @"识别已停止";
    if(!CGPreflightPostEventAccess())return @"请允许“揭棋识别”使用辅助功能";
    if(NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier!=mirrorPID)
        return @"投屏不在前台，自动走棋已关闭";
    if(!CGRectEqualToRect(bounds,visibleBounds(mirrorID,mirrorPID)))
        return @"投屏窗口已移动或关闭，请核对后重新开启";
    if(!insideSelectedWindow(pair.source,mirrorID)||!insideSelectedWindow(pair.destination,mirrorID))
        return @"棋盘被遮挡，请露出投屏窗口后重新开启";
    if(NSEvent.pressedMouseButtons || (NSEvent.modifierFlags & (NSEventModifierFlagControl|NSEventModifierFlagCommand|NSEventModifierFlagOption|NSEventModifierFlagShift)))
        return @"鼠标或组合键正在使用，已停止";
    return nil;
}
-(void)arm:(NSDictionary*)a reply:(Reply)reply {
    [self cancelMove:nil];
    if(!stream||paused||!latest||!mirrorID||mirrorPID<=0||mirrorPID==getpid()||
       CGRectIsEmpty(visibleBounds(mirrorID,mirrorPID))){
        reply(nil,@"请选择一个可见的外部投屏窗口（需 macOS 15.2 或更新）");return;
    }
    if(!CGPreflightPostEventAccess()){
        CGRequestPostEventAccess();
        reply(nil,@"请在系统设置 → 隐私与安全性 → 辅助功能中允许“揭棋识别”，再打开开关");return;
    }
    NSString *side=a[@"side"];
    if(![side isEqual:@"red"]&&![side isEqual:@"black"]){reply(nil,@"请先选我方颜色");return;}
    EventHotKeyID hid={panicID,1};
    if(!panicHandler || RegisterEventHotKey(kVK_ANSI_Period,controlKey|optionKey,hid,GetApplicationEventTarget(),0,&panicKey)!=noErr){
        reply(nil,@"紧急停止快捷键 ⌃⌥. 已被占用，请解除冲突");return;
    }
    armedKey=NSUUID.UUID.UUIDString;
    mySide=[side isEqual:@"red"]?@"w":@"b";
    // 仅在开启时让已选窗口所在应用获得一次焦点；之后不抢回用户切走的焦点。
    NSRunningApplication *app=[NSRunningApplication runningApplicationWithProcessIdentifier:mirrorPID];
    if(NSApp.isActive && !app.isActive){
        [NSApp yieldActivationToApplication:app];
        [app activateWithOptions:0];
    }
    reply(armedKey,nil);
}
-(BOOL)boundToEngine:(NSDictionary*)a {
    if(!armedKey || ![a[@"key"] isEqual:armedKey] || !stream || paused || !latest || !engine.running ||
       ![lastBest isEqual:a[@"move"]] || ![lastFen isEqual:a[@"fen"]] || [lastFen isEqual:postedFen])return NO;
    NSArray *parts=[lastFen componentsSeparatedByString:@" "];
    return parts.count>=3 && [parts[1] isEqual:mySide];
}
-(void)recheck:(NSDictionary*)a reply:(Reply)reply {
    if(![self boundToEngine:a]){reply(nil,@"引擎着法已过期，未落子");return;}
    if(NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier!=mirrorPID){
        reply(nil,@"请将投屏置前，自动走棋已关闭");return;
    }
    CGRect bounds=visibleBounds(mirrorID,mirrorPID);
    if(CGRectIsEmpty(bounds)){reply(nil,@"投屏窗口已隐藏");return;}
    int token=version.load();CGRect region=manual;
    verifiedKey=nil;verifiedFrame=nil;
    // 从同一窗口再次取图，不复用开启时的坐标。静态画面可能没有新的视频帧。
    [SCScreenshotManager captureImageWithFilter:mirrorFilter configuration:mirrorConfig completionHandler:^(CGImageRef img,NSError *err){
        if(!img||err){asyncMain(^{reply(nil,@"无法复核窗口画面，请重新选择投屏");});return;}
        CGImageRef retained=CGImageRetain(img);
        double captured=CACurrentMediaTime();
        dispatch_async(self->inference,^{
            @autoreleasepool{
                NSDictionary *fresh=nil;
                try{
                    if(self->detector && token==self->version.load())fresh=scanFrame(*self->detector,retained,region);
                }catch(const std::exception &e){NSLog(@"局面复核失败");}
                CGImageRelease(retained);
                asyncMain(^{
                    if(token!=self->version.load() || ![self boundToEngine:a] || !fresh || fresh[@"error"]){
                        reply(nil,@"棋盘有变化或画面不清，未落子");return;
                    }
                    self->verifiedKey=NSUUID.UUID.UUIDString;
                    self->verifiedFrame=fresh;self->verifiedBounds=bounds;self->verifiedTime=captured;
                    reply(@{@"ticket":self->verifiedKey,@"frame":fresh},nil);
                });
            }
        });
    }];
}
-(void)play:(NSDictionary*)a reply:(Reply)reply {
    if(![self boundToEngine:a] || ![verifiedKey isEqual:a[@"ticket"]] ||
       CACurrentMediaTime()-verifiedTime>.90){reply(nil,@"复核超时或局面已变化，未点击");return;}
    CGRect rect=verifiedBounds;
    ClickPair pair={};
    if(!chessCoordinates(verifiedFrame,a[@"grid"],lastBest,[a[@"flipped"] boolValue],rect,pair)){
        reply(nil,@"坐标不可信，请重新选择窗口并检查缩放");return;
    }
    NSString *err=[self ensureWindow:rect taps:pair];
    if(err){reply(nil,err);return;}
    // 一次性凭据防止同一着法在 WebView 刷新或引擎重复输出时重发。
    verifiedKey=nil;verifiedFrame=nil;postedFen=lastFen;
    NSString *key=armedKey;
    int epoch=version.load();
    if(!postClick(pair.source)){reply(nil,@"无法发送选子点击");return;}
    NSInteger gap=MAX(140,MIN(550,[a[@"gap"] integerValue]));
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,gap*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        if(epoch!=self->version.load()||![self->armedKey isEqual:key] || ![self->lastBest isEqual:a[@"move"]] ||
           ![self->lastFen isEqual:a[@"fen"]]){
            reply(nil,@"选子后已取消，请检查投屏的选中状态");return;
        }
        NSString *error=[self ensureWindow:rect taps:pair];
        if(error){reply(nil,error);return;}
        if(!postClick(pair.destination)){reply(nil,@"未能发出落子点击");return;}
        reply(@YES,nil);
    });
}
