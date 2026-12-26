#pragma once
#import <Cocoa/Cocoa.h>

// 只启动随应用编译、校验和签名的引擎。网页不能提供可执行路径、脚本、权重路径或命令行。
namespace Engines {
struct Profile {const char *key,*binary,*net; bool standard;};
inline constexpr Profile profiles[]={
    {"pika-next","PikafishNext","Latest/pikafish.nnue",true},
    {"pika","Pikafish","pikafish.nnue",true},
    {"fairy","FairyStockfish","xiangqi-c07e94a5c7cb.nnue",true},
    {"eleeye","ElephantEye","",true},
    {"jieqi","PikaJieQi","",false},
    {"abj","ABJChess","abjchess-20261215.nnue",false},
    {"jqe","JQE","it014.jqn",false},
};
inline const Profile *select(NSString *name,bool standard) {
    if(!name)name=standard?@"pika-next":@"jieqi";
    if(![name isKindOfClass:NSString.class])return nullptr;
    for(const auto& p:profiles)if(standard==p.standard && [name isEqualToString:@(p.key)])return &p;
    return nullptr;
}
inline bool is(const Profile *p,const char *id){return p&&!strcmp(p->key,id);}

// Fairy 的通用 UCI 棋盘纵坐标为 1…10，本应用和其他引擎为 0…9。
// 双向转换仅处理完整着法，避免误改分数、节点数和模型名称中的数字。
inline NSString *fairyMove(NSString *word,bool outbound){
    if(word.length<4||word.length>6)return word;
    NSInteger rows[2]={0,0};unichar files[2]={0,0};
    NSUInteger i=0;
    for(int j=0;j<2;j++){
        if(i+2>word.length)return word;
        unichar c=[word characterAtIndex:i++],r=[word characterAtIndex:i++];
        if(c<'a'||c>'i'||r<'0'||r>'9')return word;
        files[j]=c;rows[j]=r-'0';
        if(!outbound && r=='1' && i<word.length && [word characterAtIndex:i]=='0'){rows[j]=10;i++;}
        rows[j]+=outbound?1:-1;
        if(rows[j]<0||rows[j]>10)return word;
    }
    if(i!=word.length)return word;
    return [NSString stringWithFormat:@"%C%ld%C%ld",files[0],long(rows[0]),files[1],long(rows[1])];
}
inline NSString *convertMoves(NSString *text,bool outbound){
    NSMutableArray *parts=[[text componentsSeparatedByString:@" "] mutableCopy];
    for(NSUInteger n=0;n<parts.count;n++)parts[n]=fairyMove(parts[n],outbound);
    return [parts componentsJoinedByString:@" "];
}
inline NSString *command(const Profile *p,NSString *text){
    if(!p)return nil;
    if(is(p,"jqe")){
        if([text isEqual:@"uci"])return @"uci\nsetoption name EvalFile value it014.jqn";
        if([text hasPrefix:@"position fen "]){
            // JQE 只接受五段 FEN，第四段“已知暗吃”已经在候选池中扣除，不能传给计数解析器。
            NSMutableArray *fields=[[[text substringFromIndex:13] componentsSeparatedByString:@" "] mutableCopy];
            if(fields.count!=6)return nil;
            [fields removeObjectAtIndex:3];
            return [@"position fen " stringByAppendingString:[fields componentsJoinedByString:@" "]];
        }
    }
    if(is(p,"fairy")){
        if([text isEqual:@"uci"])return @"uci\nsetoption name UCI_Variant value xiangqi\nsetoption name EvalFile value xiangqi-c07e94a5c7cb.nnue";
        if([text hasPrefix:@"go "] && [text containsString:@" searchmoves "])return convertMoves(text,true);
    }
    if(is(p,"eleeye")){
        if([text isEqual:@"uci"])return @"ucci\nsetoption usemillisec true\nsetoption usebook false";
        if([text isEqual:@"ucinewgame"])return @"setoption newgame";
        if([text hasPrefix:@"setoption name Hash value "]){
            NSInteger mb=[[[text componentsSeparatedByString:@" "] lastObject] integerValue];
            return [NSString stringWithFormat:@"setoption hashsize %ld",long(MAX(16,MIN(1024,mb)))];
        }
        if([text hasPrefix:@"setoption "])return @"";
        if([text hasPrefix:@"go movetime "]){
            NSInteger ms=[[text substringFromIndex:12] integerValue];
            return [NSString stringWithFormat:@"go time %ld movestogo 1",long(MAX(100,MIN(120000,ms)))];
        }
        if([text isEqual:@"go infinite"])return @"go depth 64";
    }
    if((is(p,"abj")||is(p,"jqe"))&&[text hasPrefix:@"setoption name MultiPV "])return @"";
    return text;
}
inline NSString *response(const Profile *p,NSString *text,NSString *__strong &timeInfo){
    if(!text.length)return nil;
    if(is(p,"fairy")&&([text hasPrefix:@"bestmove "]||[text containsString:@" pv "]))return convertMoves(text,false);
    if(is(p,"eleeye")){
        if([text isEqual:@"ucciok"])return @"uciok";
        if([text hasPrefix:@"nobestmove"])return @"bestmove 0000";
        if([text hasPrefix:@"info time "])timeInfo=[text substringFromIndex:5];
        if([text hasPrefix:@"info depth "] && [text containsString:@" score "]){
            NSArray *fields=[text componentsSeparatedByString:@" "];
            if(fields.count>=5){
                long value=[fields[4] integerValue];
                NSString *score=std::abs(value)>9800?
                  [NSString stringWithFormat:@"mate %ld",(value<0?-1L:1L)*std::max(1L,(10001L-std::abs(value))/2)]:
                  [NSString stringWithFormat:@"cp %ld",value];
                NSString *pv=[[fields subarrayWithRange:NSMakeRange(5,fields.count-5)]componentsJoinedByString:@" "];
                return [NSString stringWithFormat:@"info depth %@ score %@ %@ %@",fields[2],score,timeInfo?:@"",pv];
            }
        }
    }
    return text;
}
}

