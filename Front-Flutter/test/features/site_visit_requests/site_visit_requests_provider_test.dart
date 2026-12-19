// SPDX-License-Identifier: Apache-2.0

import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:front_app/core/errors/exceptions.dart';
import 'package:front_app/features/site_visit_requests/data/models/site_visit_request_model.dart';
import 'package:front_app/features/site_visit_requests/data/repositories/site_visit_requests_repository.dart';
import 'package:front_app/features/site_visit_requests/presentation/providers/site_visit_requests_provider.dart';

class MockSiteVisitRequestsRepository extends Mock
    implements SiteVisitRequestsRepository {}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late MockSiteVisitRequestsRepository repo;
  late SiteVisitRequestsProvider provider;

  setUp(() {
    repo = MockSiteVisitRequestsRepository();
  });

  SiteVisitRequestModel visit({int id = 1, String title = '拜访华东客户'}) =>
      SiteVisitRequestModel(
        id: id,
        title: title,
        visitDate: '2026-12-20',
        status: 'planned',
        customerId: 42,
      );

  test('load 成功拉取网络数据（无缓存）', () async {
    provider = SiteVisitRequestsProvider(repo);
    when(() => repo.getSiteVisitRequests()).thenAnswer((_) async => [visit()]);

    await provider.load();

    expect(provider.items.single.title, '拜访华东客户');
    expect(provider.fromCache, isFalse);
    expect(provider.loading, isFalse);
    expect(provider.error, isNull);
  });

  test('load 网络失败且无缓存时置 error', () async {
    provider = SiteVisitRequestsProvider(repo);
    when(() => repo.getSiteVisitRequests())
        .thenThrow(NetworkException('网络错误'));

    await provider.load();

    expect(provider.items, isEmpty);
    expect(provider.error, contains('网络错误'));
    expect(provider.loading, isFalse);
  });

  test('add 成功追加列表', () async {
    provider = SiteVisitRequestsProvider(repo);
    when(() => repo.create(any())).thenAnswer((_) async => visit(id: 2));

    final ok = await provider.add({'title': '新拜访', 'customerId': 42});

    expect(ok, isTrue);
    expect(provider.items.single.id, 2);
    expect(provider.error, isNull);
  });

  test('add 同客户同周重复 → 返回 false 并保留错误', () async {
    provider = SiteVisitRequestsProvider(repo);
    when(() => repo.create(any())).thenThrow(
      NetworkException('同一客户同一周已有拜访计划'),
    );

    final ok = await provider.add({'title': '重复拜访', 'customerId': 42});

    expect(ok, isFalse);
    expect(provider.items, isEmpty);
    expect(provider.error, contains('同一客户同一周已有拜访计划'));
  });

  test('add 拜访日期超出未来 7 天 → 返回 false 并保留错误', () async {
    provider = SiteVisitRequestsProvider(repo);
    when(() => repo.create(any())).thenThrow(
      NetworkException('拜访日期必须在未来 7 天内'),
    );

    final ok = await provider.add({'title': '远期拜访', 'customerId': 42});

    expect(ok, isFalse);
    expect(provider.items, isEmpty);
    expect(provider.error, contains('拜访日期必须在未来 7 天内'));
  });

  test('remove 成功乐观移除', () async {
    provider = SiteVisitRequestsProvider(repo);
    when(() => repo.getSiteVisitRequests())
        .thenAnswer((_) async => [visit(id: 1), visit(id: 2, title: '拜访华南客户')]);
    await provider.load();
    when(() => repo.delete(1)).thenAnswer((_) async {});

    final ok = await provider.remove(1);

    expect(ok, isTrue);
    expect(provider.items.map((e) => e.id), [2]);
  });

  test('remove 失败恢复原列表并置 error', () async {
    provider = SiteVisitRequestsProvider(repo);
    when(() => repo.getSiteVisitRequests())
        .thenAnswer((_) async => [visit(id: 1), visit(id: 2, title: '拜访华南客户')]);
    await provider.load();
    when(() => repo.delete(1)).thenThrow(NetworkException('删除失败'));

    final ok = await provider.remove(1);

    expect(ok, isFalse);
    expect(provider.items.map((e) => e.id), [1, 2]);
    expect(provider.error, contains('删除失败'));
  });
}
