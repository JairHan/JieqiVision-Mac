// 原库仍由用户管理。持久化系统文件书签，WebView 仅取得随机编号，不能传入路径或 SQL。
-(void)openBookFile:(Reply)reply {
    NSOpenPanel *dialog=[NSOpenPanel openPanel];
    dialog.title=@"添加只读开局库";
    dialog.message=@"选择 XQB 1 或标准 SQLite 棋库。保留原文件，棋眸只保存访问书签。";
    dialog.allowsMultipleSelection=NO;
    dialog.canChooseDirectories=NO;
    NSMutableArray *types=[NSMutableArray array];
    for(NSString *extension in @[@"xqb",@"sqlite",@"sqlite3",@"db",@"db3"]){
        UTType *type=[UTType typeWithFilenameExtension:extension];
        if(type)[types addObject:type];
    }
    dialog.allowedContentTypes=types;
    [dialog beginSheetModalForWindow:window completionHandler:^(NSModalResponse result){
        if(result!=NSModalResponseOK){reply(@NO,nil);return;}
        NSURL *url=dialog.URL;
        dispatch_async(self->libraryQueue,^{
            @autoreleasepool{
                NSString *error=nil;
                LocalBooks::Reader reader;
                NSDictionary *info=reader.read(url,nil,error);
                NSData *bookmark=info?[url bookmarkDataWithOptions:NSURLBookmarkCreationMinimalBookmark includingResourceValuesForKeys:nil relativeToURL:nil error:nil]:nil;
                asyncMain(^{
                    if(!info||!bookmark){reply(nil,error?:@"无法保存文件书签");return;}
                    NSString *identifier=NSUUID.UUID.UUIDString;
                    [NSUserDefaults.standardUserDefaults setObject:bookmark forKey:[@"bookfile." stringByAppendingString:identifier]];
                    reply(@{@"ref":identifier,@"name":url.lastPathComponent,@"format":info[@"format"]},nil);
                });
            }
        });
    }];
}
-(void)queryBookFile:(NSDictionary*)a reply:(Reply)reply {
    NSString *key=a[@"ref"];
    if(![key isKindOfClass:NSString.class]||![[NSUUID alloc]initWithUUIDString:key]){reply(nil,@"请重新选择棋库");return;}
    NSData *saved=[NSUserDefaults.standardUserDefaults dataForKey:[@"bookfile." stringByAppendingString:key]];
    if(!saved){reply(nil,@"未找到此棋库，请重新添加");return;}
    dispatch_async(libraryQueue,^{
        @autoreleasepool{
            BOOL stale=NO;
            NSURL *url=[NSURL URLByResolvingBookmarkData:saved options:NSURLBookmarkResolutionWithoutUI|NSURLBookmarkResolutionWithoutMounting relativeToURL:nil bookmarkDataIsStale:&stale error:nil];
            NSString *error=nil;
            LocalBooks::Reader reader;
            NSDictionary *info=url?reader.read(url,a,error):nil;
            asyncMain(^{if(!info)reply(nil,error?:@"文件书签失效，请重新添加棋库");else reply(info,nil);});
        }
    });
}
-(void)queryCloudBook:(NSDictionary*)a reply:(Reply)reply {
    // 单一在途请求。网络使用独立临时会话，不带 cookie、凭据或本地棋谱。云端返回值从不进入原生落子凭据。
    NSString *board=a[@"board"],*metric=a[@"metric"];
    if(![board isKindOfClass:NSString.class]||board.length>340||
       [board rangeOfString:@"^[-a-zA-Z0-9/ ]+$" options:NSRegularExpressionSearch].location==NSNotFound||
       ![@[@"dtm",@"dtc"]containsObject:metric]){reply(nil,@"云库查询参数错误");return;}
    const BOOL custom=[a[@"service"]isEqual:@"custom"];
    const BOOL plain=[a[@"service"]isEqual:@"http"];
    if(plain&&![a[@"manual"]boolValue]){reply(nil,@"明文接口仅支持手动查询");return;}
    if(!custom&&([board containsString:@"x"]||[board containsString:@"X"]||![a[@"variant"]isEqual:@"xiangqi"])){reply(nil,@"中国象棋云库仅支持普通象棋");return;}
    NSString *endpoint=custom?a[@"url"]:(plain?@"http://www.chessdb.cn/chessdb.php":@"https://www.chessdb.cn/chessdb.php");
    if(![endpoint isKindOfClass:NSString.class]||endpoint.length>450){reply(nil,@"云库地址无效");return;}
    NSURLComponents *parts=[NSURLComponents componentsWithString:endpoint];
    if(!parts.host.length||parts.user||parts.password||parts.query||parts.fragment||
       (custom&&![parts.scheme.lowercaseString isEqual:@"https"])){reply(nil,@"请使用不带账号和查询参数的 HTTPS 地址");return;}
    NSMutableArray *fields=[NSMutableArray array];
    NSDictionary *values=@{@"board":board,@"action":@"queryall",@"learn":@"0",@"egtbmetric":metric};
    for(NSString *name in values)[fields addObject:[NSURLQueryItem queryItemWithName:name value:values[name]]];
    if(custom)[fields addObject:[NSURLQueryItem queryItemWithName:@"variant" value:a[@"variant"]]];
    parts.queryItems=fields;
    if(!parts.URL){reply(nil,@"云库地址无效");return;}
    [cloudTask cancel];
    NSTimeInterval timeout=MAX(.5,MIN(12,[a[@"ms"]doubleValue]/1000));
    NSURLSessionConfiguration *config=NSURLSessionConfiguration.ephemeralSessionConfiguration;
    config.timeoutIntervalForRequest=timeout;
    config.timeoutIntervalForResource=timeout;
    config.HTTPCookieStorage=nil;config.URLCredentialStorage=nil;config.URLCache=nil;config.HTTPShouldSetCookies=NO;
    NSURLSession *session=[NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:nil];
    cloudTask=[session dataTaskWithURL:parts.URL completionHandler:^(NSData *data,NSURLResponse *response,NSError *err){
        [session finishTasksAndInvalidate];
        NSInteger code=[(NSHTTPURLResponse*)response statusCode];
        NSString *body=data.length<=262144?[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding]:nil;
        asyncMain(^{
            if(err){
                NSString *message=err.code==NSURLErrorTimedOut?@"云库超时，本地分析继续":
                    (err.code<=NSURLErrorSecureConnectionFailed&&err.code>=NSURLErrorClientCertificateRequired)?@"云库 HTTPS 证书校验未通过，未自动切换协议":
                    err.code==NSURLErrorCancelled?@"旧查询已取消":[NSString stringWithFormat:@"云库连接失败（%ld），本地分析继续",(long)err.code];
                reply(nil,message);return;
            }
            if(code!=200||!body){reply(nil,[NSString stringWithFormat:@"云库未返回有效结果（%ld）",(long)code]);return;}
            reply(body,nil);
        });
    }];
    [cloudTask resume];
}
-(void)URLSession:(NSURLSession*)session task:(NSURLSessionTask*)task willPerformHTTPRedirection:(NSHTTPURLResponse*)response newRequest:(NSURLRequest*)request completionHandler:(void (^)(NSURLRequest*))handler {
    handler(nil);
}
-(void)URLSession:(NSURLSession*)session dataTask:(NSURLSessionDataTask*)task didReceiveResponse:(NSURLResponse*)response completionHandler:(void (^)(NSURLSessionResponseDisposition))handler {
    handler(response.expectedContentLength>262144?NSURLSessionResponseCancel:NSURLSessionResponseAllow);
}
