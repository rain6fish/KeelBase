// SPDX-License-Identifier: Apache-2.0

import 'package:flutter/cupertino.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:provider/provider.dart';
import 'package:front_app/core/errors/exceptions.dart';
import 'package:front_app/features/site_visit_requests/data/models/site_visit_request_model.dart';
import 'package:front_app/features/site_visit_requests/data/repositories/site_visit_requests_repository.dart';
import 'package:front_app/features/site_visit_requests/presentation/pages/site_visit_requests_page.dart';
import 'package:front_app/features/site_visit_requests/presentation/providers/site_visit_requests_provider.dart';
import '../helpers.dart';

class MockSiteVisitRequestsRepository extends Mock
    implements SiteVisitRequestsRepository {}

void main() {
  late MockSiteVisitRequestsRepository repo;
  late SiteVisitRequestsProvider provider;

  setUp(() {
    repo = MockSiteVisitRequestsRepository();
    provider = SiteVisitRequestsProvider(repo); // 默认 AppCache.unavailable
  });

  tearDown(() {
    provider.dispose();
  });

  SiteVisitRequestModel visit({
    int id = 1,
    String title = '拜访华东客户',
  }) =>
      SiteVisitRequestModel(
        id: id,
        title: title,
        visitDate: '2026-12-20',
        status: 'planned',
        customerId: 42,
      );

  Widget wrap() => wrapCupertinoPage(
        const SiteVisitRequestsPage(),
        providers: [
          ChangeNotifierProvider<SiteVisitRequestsProvider>.value(
            value: provider,
          ),
        ],
      );

  Future<void> pumpPage(WidgetTester tester) async {
    await tester.pumpWidget(wrap());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
  }

  Future<void> openAddSheet(WidgetTester tester) async {
    await tester.tap(find.byIcon(CupertinoIcons.add));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('新增拜访计划'), findsOneWidget);
  }

  Future<void> settleToast(WidgetTester tester) async {
    await tester.pump(const Duration(seconds: 3));
    await tester.pump(const Duration(milliseconds: 400));
  }

  testWidgets('渲染拜访列表', (tester) async {
    when(() => repo.getSiteVisitRequests()).thenAnswer((_) async => [
          visit(),
          visit(id: 2, title: '拜访华南客户'),
        ]);

    await pumpPage(tester);

    expect(find.text('拜访计划'), findsOneWidget);
    expect(find.text('拜访华东客户'), findsOneWidget);
    expect(find.text('拜访华南客户'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('空列表显示空态', (tester) async {
    when(() => repo.getSiteVisitRequests()).thenAnswer((_) async => []);

    await pumpPage(tester);

    expect(find.text('暂无拜访计划'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('删除走确认弹层并移除', (tester) async {
    when(() => repo.getSiteVisitRequests()).thenAnswer((_) async => [
          visit(),
          visit(id: 2, title: '拜访华南客户'),
        ]);
    when(() => repo.delete(1)).thenAnswer((_) async {});

    await pumpPage(tester);

    await tester.tap(find.byIcon(CupertinoIcons.trash).first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.text('删除该拜访计划？'), findsOneWidget);
    await tester.tap(find.text('删除'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    verify(() => repo.delete(1)).called(1);
    expect(find.text('拜访华东客户'), findsNothing);
    expect(find.text('拜访华南客户'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('新增成功追加到列表', (tester) async {
    when(() => repo.getSiteVisitRequests()).thenAnswer((_) async => []);
    when(() => repo.create(any())).thenAnswer(
      (_) async => visit(id: 9, title: '新拜访计划'),
    );

    await pumpPage(tester);
    await openAddSheet(tester);

    await tester.enterText(find.byType(CupertinoTextField).first, '新拜访计划');
    await tester.tap(find.text('保存'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    await tester.pump(const Duration(milliseconds: 400));

    verify(() => repo.create(any())).called(1);
    expect(find.text('新拜访计划'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('同客户同周重复 → 提示原因且弹层保留输入', (tester) async {
    when(() => repo.getSiteVisitRequests()).thenAnswer((_) async => []);
    when(() => repo.create(any())).thenThrow(
      NetworkException('同一客户同一周已有拜访计划'),
    );

    await pumpPage(tester);
    await openAddSheet(tester);

    await tester.enterText(find.byType(CupertinoTextField).first, '重复拜访');
    await tester.tap(find.text('保存'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.textContaining('同一客户同一周已有拜访计划'), findsOneWidget);
    // 失败时弹层不收起，输入不作废。
    expect(find.text('新增拜访计划'), findsOneWidget);
    expect(find.text('重复拜访'), findsOneWidget);

    await settleToast(tester);
    expect(tester.takeException(), isNull);
  });

  testWidgets('拜访日期超出未来 7 天 → 提示原因且弹层保留输入', (tester) async {
    when(() => repo.getSiteVisitRequests()).thenAnswer((_) async => []);
    when(() => repo.create(any())).thenThrow(
      NetworkException('拜访日期必须在未来 7 天内'),
    );

    await pumpPage(tester);
    await openAddSheet(tester);

    await tester.enterText(find.byType(CupertinoTextField).first, '远期拜访');
    await tester.tap(find.text('保存'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.textContaining('拜访日期必须在未来 7 天内'), findsOneWidget);
    expect(find.text('新增拜访计划'), findsOneWidget);
    expect(find.text('远期拜访'), findsOneWidget);

    await settleToast(tester);
    expect(tester.takeException(), isNull);
  });

  testWidgets('删除失败提示错误并恢复条目', (tester) async {
    when(() => repo.getSiteVisitRequests()).thenAnswer((_) async => [visit()]);
    when(() => repo.delete(1)).thenThrow(NetworkException('删除失败'));

    await pumpPage(tester);

    await tester.tap(find.byIcon(CupertinoIcons.trash).first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));
    await tester.tap(find.text('删除'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.textContaining('删除失败'), findsOneWidget);
    expect(find.text('拜访华东客户'), findsOneWidget);

    await settleToast(tester);
    expect(tester.takeException(), isNull);
  });
}
