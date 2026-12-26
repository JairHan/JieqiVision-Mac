// 系统授权来自单窗口选择器。短时流服务故障只复用原过滤器，不能按标题另找窗口。
-(BOOL)recoverableStream:(NSError*)error {
    if(![error.domain isEqual:SCStreamErrorDomain])return NO;
    return error.code==SCStreamErrorFailedApplicationConnectionInterrupted ||
           error.code==SCStreamErrorFailedApplicationConnectionInvalid ||
           error.code==SCStreamErrorInternalError || error.code==SCStreamErrorFailedToStart;
}
-(void)streamFailed:(SCStream*)failed error:(NSError*)error {
    if(failed!=stream)return;
    if(![self recoverableStream:error]||!selectedFilter||!mirrorID||mirrorPID<=0||
       ![NSRunningApplication runningApplicationWithProcessIdentifier:mirrorPID]||
       streamAttempts>=3||!engineSession&&armedKey){
        [self endScan:nil];
        [self status:@"warning" message:@"原共享已结束，请重新选择窗口"];
        return;
    }
    ++streamAttempts;
    const NSUInteger token=++streamRepair;
    suspended=YES;
    [self pauseInputForSignal];
    [self finishWindowFrame:NULL time:0];
    ++version;
    if(latest){CGImageRelease(latest);latest=NULL;}
    repeats=0;changed=NO;
    [self status:@"warning" message:[NSString stringWithFormat:@"正在恢复原窗口共享 · 第 %lu 次",(unsigned long)streamAttempts]];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,streamAttempts*400*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
        [self restartSelectedStream:failed token:token];
    });
}
-(void)restartSelectedStream:(SCStream*)failed token:(NSUInteger)token {
    if(token!=streamRepair||stream!=failed||!selectedFilter)return;
    if(CGRectIsEmpty(visibleBounds(mirrorID,mirrorPID))){
        // 最小化期间只等原编号和所属进程重新可见，不循环重建流，更不按标题绑定另一窗口。
        if(!CGRectIsEmpty(selectedBounds(mirrorID,mirrorPID,false))){
            waitingForVisible=YES;
            [self status:@"warning" message:@"已保留连线，等待原窗口恢复"];
            return;
        }
        [self endScan:nil];[self status:@"warning" message:@"原窗口已关闭，请重新选择"];return;
    }
    waitingForVisible=NO;
    SCStream *replacement=[[SCStream alloc]initWithFilter:selectedFilter configuration:mirrorConfig delegate:self];
    stream=replacement;
    NSError *problem=nil;
    if(![replacement addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:dispatch_get_main_queue() error:&problem]){
        [self streamFailed:replacement error:problem];return;
    }
    [replacement startCaptureWithCompletionHandler:^(NSError *issue){
        if(issue)asyncMain(^{[self streamFailed:replacement error:issue];});
    }];
}
// 此通知只标记环境由不可用变为可用。收件方必须重新取独立帧，不能凭通知直接点棋盘。
-(void)signalInputChange {
    if(!armedKey||!inputBlocker||!stream||paused||suspended||!latest||inputInFlight||[self inputUnavailable])return;
    CGRect target=visibleBounds(mirrorID,mirrorPID);
    if(CGRectIsEmpty(target))return;
    if([inputBlocker isEqual:@"points"]&&![self usesWindowEvents]&&
       CGRectEqualToRect(target,verifiedBounds)&&
       (!insideSelectedWindow(blockedPoints.source,mirrorID)||!insideSelectedWindow(blockedPoints.destination,mirrorID)||
        NSEvent.pressedMouseButtons||(NSEvent.modifierFlags&(NSEventModifierFlagControl|NSEventModifierFlagCommand|NSEventModifierFlagOption|NSEventModifierFlagShift))))return;
    inputBlocker=nil;
    [self emit:@"onMoveReady" value:@{@"session":@(sourceSession),@"key":armedKey}];
}
-(void)syncStreamGeometry {
    if(!mirrorID||!stream||!mirrorConfig||paused||waitingFrame||inputInFlight||continueBusy)return;
    double now=CACurrentMediaTime();
    if(now-lastGeometryCheck<.6)return;
    lastGeometryCheck=now;
    CGRect rect=visibleBounds(mirrorID,mirrorPID);
    if(waitingForVisible){
        if(!CGRectIsEmpty(rect)||CGRectIsEmpty(selectedBounds(mirrorID,mirrorPID,false)))
            [self restartSelectedStream:stream token:streamRepair];
        return;
    }
    if(suspended||CGRectIsEmpty(rect))return;
    [self signalInputChange];
    if(!CGRectIsEmpty(observedRect)&&!CGRectEqualToRect(rect,observedRect)){
        verifiedKey=nil;verifiedFrame=nil;
        ++inputEpoch;
        ++geometryEpoch;
        if(fabs(rect.size.width-observedRect.size.width)>1||fabs(rect.size.height-observedRect.size.height)>1){
            // 跨屏或缩放后在同一流重建采样尺寸。丢弃旧尺寸的排队结果，保留实盘着法链与回读锁。
            ++version;
            ++seriesEpoch;
            matchAt=0;lastProbeSequence=0;
            double scale=MIN(MAX(1.,selectedFilter.pointPixelScale),1800./MAX(1.,MAX(rect.size.width,rect.size.height)));
            mirrorConfig.width=MAX(2,((int)(rect.size.width*scale))&~1);
            mirrorConfig.height=MAX(2,((int)(rect.size.height*scale))&~1);
            if(latest){CGImageRelease(latest);latest=NULL;}
            changed=NO;repeats=0;forceScan=YES;lastCapture=0;
            [self emit:@"onStreamLag" value:@(sourceSession)];
            [stream updateConfiguration:mirrorConfig completionHandler:^(NSError *issue){
                if(issue)NSLog(@"棋眸：共享窗口尺寸暂未更新");
            }];
        }
    }
    observedRect=rect;
}
-(NSString*)thermalLevel {
    switch(NSProcessInfo.processInfo.thermalState){
        case NSProcessInfoThermalStateSerious:return @"serious";
        case NSProcessInfoThermalStateCritical:return @"critical";
        case NSProcessInfoThermalStateFair:return @"fair";
        default:return @"normal";
    }
}
-(void)thermalChanged:(NSNotification*)note {
    asyncMain(^{[self emit:@"onThermal" value:[self thermalLevel]];});
}
