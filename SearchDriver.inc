// 搜索和输入分开授权。只有本轮前台任务或确实匹配实盘的预测任务才有资格申请独立新帧。
// 所有时刻均来自同一个主机单调时钟，JS 收到消息的时间不参与原生放行判断。
-(void)forgetSearch {
    if(handTimer){dispatch_source_cancel(handTimer);handTimer=nil;}
    ++searchEpoch;
    searchTask=nil;searchArm=nil;searchRole=nil;
    searchAttempt=0;searchStopSent=NO;
    verifiedKey=nil;verifiedFrame=nil;
}
-(void)scheduleSearchStop:(NSUInteger)epoch {
    if(epoch!=searchEpoch||!engine.running||!acceptingBest||searchStopSent||searchEnd<=0)return;
    double remaining=MAX(searchEnd,recoveryFloor)-CACurrentMediaTime();
    // 延迟任务排队期间可能换局、换引擎或急停，因此每次唤醒均重新检查代号与时间。
    if(remaining>0){
        __weak JieApp *weak=self;
        // 普通延时任务会被系统合并唤醒，长步时可能多等几十毫秒。只给本手收束使用精确定时器。
        if(handTimer)dispatch_source_cancel(handTimer);
        handTimer=dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER,0,DISPATCH_TIMER_STRICT,dispatch_get_main_queue());
        dispatch_source_set_timer(handTimer,dispatch_time(DISPATCH_TIME_NOW,(int64_t)ceil(remaining*NSEC_PER_SEC)),DISPATCH_TIME_FOREVER,0);
        dispatch_source_set_event_handler(handTimer,^{[weak scheduleSearchStop:epoch];});
        dispatch_resume(handTimer);
        return;
    }
    searchStopSent=YES;
    @try{
        [pipeIn.fileHandleForWriting writeData:[@"stop\n" dataUsingEncoding:NSUTF8StringEncoding]];
        [self emit:@"onStudioEngine" value:@{@"id":engineSession,@"task":searchTask,@"attempt":@(searchAttempt),@"timedStop":@YES}];
    }@catch(NSException *error){
        [self emit:@"onStudioEngine" value:@{@"id":engineSession,@"exited":@YES}];
    }
}
-(NSDictionary*)beginTiming:(NSDictionary*)t {
    const double now=CACurrentMediaTime();
    if(handTimer){dispatch_source_cancel(handTimer);handTimer=nil;}
    ++searchEpoch;
    searchStopSent=NO;
    searchTask=t[@"task"];
    searchRole=t[@"role"];
    searchAttempt=[t[@"attempt"] unsignedIntegerValue];
    searchArm=([searchRole isEqual:@"move"]||[searchRole isEqual:@"forecast"])?armedKey:nil;
    // 早返续算或子进程崩溃后，仍使用本手首次成功写入的起点。换任务后不会复用旧时间。
    NSString *budget=t[@"budget"]?:searchTask;
    if(![handToken isEqual:budget]||searchAttempt==1){
        handToken=budget;handStart=now;
        const double limit=MAX(0,MIN(120000,[t[@"limitMs"]integerValue]))/1000.0;
        searchEnd=limit>0?now+limit:0;
        handMinimum=earliestAction=now+MAX(0,MIN(30000,[t[@"minMs"]integerValue]))/1000.0;
        if([t[@"exact"]boolValue])earliestAction=MAX(searchEnd,earliestAction);
    }
    // 原截止保留用于计量。只在预算耗尽的子进程重启时保障一次最短有效搜索。
    recoveryFloor=[t[@"recover"] boolValue]&&searchAttempt>1?now+.100:0;
    if(searchEnd>0)[self scheduleSearchStop:searchEpoch];
    return @{@"timed":@YES,@"elapsedMs":@((now-handStart)*1000.0)};
}
-(BOOL)promoteSearch:(NSDictionary*)a {
    if(![searchRole isEqual:@"forecast"]||![a[@"task"]isEqual:searchTask]||
       ![engineSession isEqual:a[@"session"]]||![lastFen isEqual:a[@"fen"]]||
       !armedKey||![searchArm isEqual:armedKey]||moveHeld||!stream||paused||!engine.running||
       ![lastFen componentsSeparatedByString:@" "].count||[lastFen isEqual:postedFen])return NO;
    NSArray *fields=[lastFen componentsSeparatedByString:@" "];
    if(fields.count<3||![fields[1] isEqual:mySide])return NO;
    searchRole=@"move";
    handMinimum=earliestAction=CACurrentMediaTime()+MAX(0,MIN(30000,[a[@"minMs"]integerValue]))/1000.0;
    return YES;
}
-(BOOL)validSearchForPlay:(NSDictionary*)a {
    if(!engineSession)return YES; // 经典版仍有独立的引擎与落子校验。
    return [searchRole isEqual:@"move"]&&[a[@"task"]isEqual:searchTask]&&
        [searchArm isEqual:armedKey]&&CACurrentMediaTime()>=earliestAction;
}
