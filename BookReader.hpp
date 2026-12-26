#pragma once
#import <Foundation/Foundation.h>
#include <sqlite3.h>
#include <chrono>

// 在用户选择的文件上只打开只读连接。只接受已知表名和字段名，既不执行库里的视图，也不加载扩展。
namespace LocalBooks {
class Reader {
    sqlite3 *db=nullptr;
    using Clock=std::chrono::steady_clock;
    Clock::time_point stopAt;
    static int expired(void *p){return Clock::now()>=static_cast<Reader*>(p)->stopAt;}
    static NSString *string(sqlite3_stmt *stmt,int col){
        auto bytes=sqlite3_column_text(stmt,col);
        if(!bytes||sqlite3_column_bytes(stmt,col)>512)return @"";
        return [NSString stringWithUTF8String:(const char *)bytes]?:@"";
    }
    NSString *first(NSArray *names, NSSet *columns,NSString *fallback){
        for(NSString *name in names)if([columns containsObject:name])return [NSString stringWithFormat:@"\"%@\"",name];
        return fallback;
    }
    bool ordinary(NSString *table){
        sqlite3_stmt *stmt=nullptr;
        if(sqlite3_prepare_v2(db,"SELECT type FROM pragma_table_list WHERE name=? COLLATE NOCASE AND schema='main'",-1,&stmt,nullptr)!=SQLITE_OK)return false;
        sqlite3_bind_text(stmt,1,table.UTF8String,-1,SQLITE_TRANSIENT);
        const bool ok=sqlite3_step(stmt)==SQLITE_ROW && [string(stmt,0) isEqualToString:@"table"];
        sqlite3_finalize(stmt);
        return ok;
    }
public:
    Reader()=default;
    Reader(const Reader&)=delete;
    Reader &operator=(const Reader&)=delete;
    ~Reader(){if(db)sqlite3_close_v2(db);}
    NSDictionary *read(NSURL *url,NSDictionary *request,NSString *__strong &error) {
        NSDictionary *attributes=[NSFileManager.defaultManager attributesOfItemAtPath:url.path error:nil];
        if(![attributes[NSFileType]isEqual:NSFileTypeRegular]){error=@"原库已移动，请重新选择";return nil;}
        if(sqlite3_open_v2(url.fileSystemRepresentation,&db,SQLITE_OPEN_READONLY|SQLITE_OPEN_NOMUTEX|SQLITE_OPEN_NOFOLLOW,nullptr)!=SQLITE_OK){
            error=@"无法以只读方式打开此库";return nil;
        }
        sqlite3_db_config(db,SQLITE_DBCONFIG_DEFENSIVE,1,nullptr);
        sqlite3_db_config(db,SQLITE_DBCONFIG_TRUSTED_SCHEMA,0,nullptr);
        sqlite3_limit(db,SQLITE_LIMIT_LENGTH,1024*1024);
        sqlite3_busy_timeout(db,120);
        stopAt=Clock::now()+std::chrono::milliseconds(request?550:1800);
        sqlite3_progress_handler(db,2500,expired,this);
        NSString *table=nil;
        for(NSString *name in @[@"book",@"openings",@"moves",@"opening_book"]){
            if(ordinary(name)){table=name;break;}
        }
        if(!table){error=@"未找到公开格式的 book、moves、openings 或 opening_book 数据表";return nil;}
        sqlite3_stmt *stmt=nullptr;
        NSString *info=[NSString stringWithFormat:@"PRAGMA table_info(\"%@\")",table];
        if(sqlite3_prepare_v2(db,info.UTF8String,-1,&stmt,nullptr)!=SQLITE_OK){error=@"无法读取棋库字段";return nil;}
        NSMutableSet *columns=[NSMutableSet set];
        BOOL blob=NO;
        while(sqlite3_step(stmt)==SQLITE_ROW){
            NSString *field=string(stmt,1).lowercaseString;
            [columns addObject:field];
            if([field isEqual:@"key"]&&[string(stmt,2).uppercaseString containsString:@"BLOB"])blob=YES;
        }
        sqlite3_finalize(stmt);
        NSString *fen=first(@[@"fen",@"position",@"board",@"key"],columns,nil);
        NSString *move=first(@[@"move",@"uci",@"uci_move",@"iccs"],columns,nil);
        if(!fen||!move){error=@"棋库需要局面字段和着法字段";return nil;}
        if(blob){
            if(!ordinary(@"information")||sqlite3_prepare_v2(db,"SELECT name,value FROM information WHERE name IN ('type','version') LIMIT 2",-1,&stmt,nullptr)!=SQLITE_OK){error=@"无法确认 XQB 格式";return nil;}
            NSMutableDictionary *meta=[NSMutableDictionary dictionary];
            while(sqlite3_step(stmt)==SQLITE_ROW)meta[string(stmt,0)]=string(stmt,1);
            sqlite3_finalize(stmt);
            if(![meta[@"type"]isEqual:@"xiangqi"]||![meta[@"version"]isEqual:@"1"]){error=@"仅支持 XQB 第 1 版普通象棋库";return nil;}
        }
        NSString *format=blob?@"XQB 1":@"SQLite";
        if(!request)return @{@"format":format};
        if(blob&&![request[@"variant"] isEqual:@"xiangqi"])return @{@"format":format,@"rows":@[]};
        NSString *score=first(@[@"priority",@"score",@"weight"],columns,@"1");
        NSString *memo=first(@[@"title",@"memo",@"comment",@"note"],columns,@"''");
        NSString *win=first(@[@"win",@"wins",@"won"],columns,@"0");
        NSString *loss=first(@[@"lost",@"loss",@"losses"],columns,@"0");
        NSString *draw=first(@[@"draw",@"draws"],columns,@"0");
        NSString *valid=first(@[@"valid",@"allowed",@"enabled"],columns,@"1");
        NSArray *terms=request[@"terms"];
        if(![terms isKindOfClass:NSArray.class]||terms.count<1||terms.count>12){error=@"局面索引不完整";return nil;}
        NSMutableArray *placeholders=[NSMutableArray array];
        for(NSUInteger i=0;i<(blob?1:terms.count);i++)[placeholders addObject:@"?"];
        NSString *sql=[NSString stringWithFormat:@"SELECT %@,%@,%@,%@,%@,%@,%@ FROM \"%@\" WHERE %@ IN (%@) LIMIT 256",move,score,memo,win,draw,loss,valid,table,fen,[placeholders componentsJoinedByString:@","]];
        if(sqlite3_prepare_v2(db,sql.UTF8String,-1,&stmt,nullptr)!=SQLITE_OK){error=@"读取棋库索引失败";return nil;}
        if(blob){
            auto data=[[NSData alloc]initWithBase64EncodedString:request[@"key"]?:@"" options:0];
            if(!data||data.length<12||data.length>28){sqlite3_finalize(stmt);error=@"XQB 局面索引无效";return nil;}
            sqlite3_bind_blob(stmt,1,data.bytes,(int)data.length,SQLITE_TRANSIENT);
        }else{
            int i=0;
            for(NSString *term in terms){
                if(![term isKindOfClass:NSString.class]||term.length>540){sqlite3_finalize(stmt);error=@"局面查询异常";return nil;}
                sqlite3_bind_text(stmt,++i,term.UTF8String,-1,SQLITE_TRANSIENT);
            }
        }
        NSMutableArray *rows=[NSMutableArray array];
        int code;
        while((code=sqlite3_step(stmt))==SQLITE_ROW){
            if(!sqlite3_column_int(stmt,6))continue;
            id encoded=blob?(id)@(sqlite3_column_int(stmt,0)):string(stmt,0);
            [rows addObject:@{@"move":encoded,@"score":@(sqlite3_column_int(stmt,1)),@"memo":string(stmt,2),
               @"won":@(sqlite3_column_int(stmt,3)),@"draw":@(sqlite3_column_int(stmt,4)),@"lost":@(sqlite3_column_int(stmt,5))}];
        }
        sqlite3_finalize(stmt);
        if(code!=SQLITE_DONE){error=code==SQLITE_INTERRUPT?@"查询超时，请为局面列建立索引":@"外部棋库不可读";return nil;}
        return @{@"format":format,@"rows":rows};
    }
};
}
