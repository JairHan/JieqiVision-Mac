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
        if(token!=self->streamRepair||self->stream!=failed||!self->selectedFilter)return;
        // 只对原来由用户选定且仍属于同一进程的窗口重建采样。授权已失效时不会再次申请。
        if(CGRectIsEmpty(visibleBounds(self->mirrorID,self->mirrorPID))){
            [self endScan:nil];[self status:@"warning" message:@"原窗口已不可见，请重新选择"];return;
        }
        SCStream *replacement=[[SCStream alloc]initWithFilter:self->selectedFilter configuration:self->mirrorConfig delegate:self];
        self->stream=replacement;
        NSError *problem=nil;
        if(![replacement addStreamOutput:self type:SCStreamOutputTypeScreen sampleHandlerQueue:dispatch_get_main_queue() error:&problem]){
            [self streamFailed:replacement error:problem];return;
        }
        [replacement startCaptureWithCompletionHandler:^(NSError *issue){
            if(issue)asyncMain(^{[self streamFailed:replacement error:issue];});
        }];
    });
}
-(void)syncStreamGeometry {
    if(!mirrorID||!stream||!mirrorConfig||suspended||paused||waitingFrame||inputInFlight||continueBusy)return;
    double now=CACurrentMediaTime();
    if(now-lastGeometryCheck<.6)return;
    lastGeometryCheck=now;
    CGRect rect=visibleBounds(mirrorID,mirrorPID);
    if(CGRectIsEmpty(rect))return;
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
