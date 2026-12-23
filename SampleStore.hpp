#pragma once
#import <Foundation/Foundation.h>
#include <sys/stat.h>
#include <stdio.h>

namespace SampleStore {
constexpr uint64_t MiB=1024ULL*1024;
constexpr uint64_t totalLimit=4096*MiB;
constexpr uint64_t autoLimit=totalLimit-64*MiB; // 总额内给主动标记留出空间。
constexpr uint64_t batchLimit=512*MiB;
constexpr NSUInteger batchCount=500;
struct Usage { uint64_t bytes=0; NSUInteger count=0; };
static NSURL *archive(NSURL *folder){
    return [folder.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"识别样本归档" isDirectory:YES];
}
static Usage measure(NSURL *folder,BOOL deep) {
    Usage u;
    NSDirectoryEnumerationOptions opts=NSDirectoryEnumerationSkipsHiddenFiles;
    if(!deep)opts|=NSDirectoryEnumerationSkipsSubdirectoryDescendants;
    NSDirectoryEnumerator *list=[NSFileManager.defaultManager enumeratorAtURL:folder includingPropertiesForKeys:@[NSURLIsRegularFileKey,NSURLFileSizeKey] options:opts errorHandler:nil];
    for(NSURL *file in list){
        NSNumber *regular=nil,*size=nil;
        [file getResourceValue:&regular forKey:NSURLIsRegularFileKey error:nil];
        if(!regular.boolValue)continue;
        [file getResourceValue:&size forKey:NSURLFileSizeKey error:nil];
        u.bytes+=size.unsignedLongLongValue;
        if([file.pathExtension isEqualToString:@"png"])++u.count;
    }
    return u;
}
static bool regularFile(NSURL *file) {
    struct stat s{};
    return lstat(file.fileSystemRepresentation,&s)==0 && S_ISREG(s.st_mode);
}
// 只整理程序创建的、元数据与图片一一对应的自动样本。手工标记、用户反馈和不完整文件原地保留。
static NSInteger roll(NSURL *dir) {
    NSFileManager *fm=NSFileManager.defaultManager;
    NSSet *autoReasons=[NSSet setWithArray:@[@"识别失败",@"模型冲突或补检",@"待核对",@"单格变化",@"疑似漏子",@"多格变化",@"稳定局面",@"动画或遮挡"]];
    NSDateFormatter *fmt=[NSDateFormatter new];fmt.locale=[NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];fmt.dateFormat=@"yyyyMMdd-HHmmss";
    NSString *tag=[NSString stringWithFormat:@"%@-%@",[fmt stringFromDate:[NSDate date]],[NSUUID.UUID.UUIDString substringToIndex:6]];
    NSURL *dst=[archive(dir) URLByAppendingPathComponent:tag isDirectory:YES];
    NSInteger moved=0;
    NSArray *files=[fm contentsOfDirectoryAtURL:dir includingPropertiesForKeys:nil options:NSDirectoryEnumerationSkipsHiddenFiles error:nil];
    for(NSURL *meta in files) @autoreleasepool {
        if(![meta.pathExtension isEqual:@"json"] || !regularFile(meta))continue;
        NSURL *img=[meta.URLByDeletingPathExtension URLByAppendingPathExtension:@"png"];
        if(!regularFile(img))continue;
        NSData *bytes=[NSData dataWithContentsOfURL:meta];
        NSDictionary *obj=bytes?[NSJSONSerialization JSONObjectWithData:bytes options:0 error:nil]:nil;
        if(![obj isKindOfClass:NSDictionary.class] || ![obj[@"schema"] isEqual:@1] || obj[@"reference"] ||
           ![autoReasons containsObject:obj[@"reason"]] || ![img.lastPathComponent isEqual:obj[@"image"]])continue;
        if(!moved && ![fm createDirectoryAtURL:dst withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions:@0700} error:nil])return -1;
        NSURL *imageDst=[dst URLByAppendingPathComponent:img.lastPathComponent],*metaDst=[dst URLByAppendingPathComponent:meta.lastPathComponent];
        // 仅同卷改名，不覆盖现存文件。第二步失败时撤销第一步，绝不删掉样本。
        if(renamex_np(img.fileSystemRepresentation,imageDst.fileSystemRepresentation,RENAME_EXCL)!=0)return -1;
        if(renamex_np(meta.fileSystemRepresentation,metaDst.fileSystemRepresentation,RENAME_EXCL)!=0){
            if(renamex_np(imageDst.fileSystemRepresentation,img.fileSystemRepresentation,RENAME_EXCL)!=0)
                NSLog(@"请核对未配对的样本 %@",img.lastPathComponent);
            return -1;
        }
        ++moved;
    }
    return moved;
}
}
