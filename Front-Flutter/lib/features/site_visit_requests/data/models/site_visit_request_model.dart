// SPDX-License-Identifier: Apache-2.0

class SiteVisitRequestModel {
  final int id;
  final String title;
  final String? visitDate;
  final String? note;
  final String status;
  final int? customerId;

  const SiteVisitRequestModel({
    required this.id,
    required this.title,
    this.visitDate,
    this.note,
    this.status = 'planned',
    this.customerId,
  });

  factory SiteVisitRequestModel.fromJson(Map<String, dynamic> json) {
    return SiteVisitRequestModel(
      id: json['id'] as int? ?? 0,
      title: (json['title'] as String? ?? '').trim(),
      visitDate: json['visitDate'] as String?,
      note: json['note'] as String?,
      status: json['status'] as String? ?? 'planned',
      customerId: json['customerId'] as int?,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'title': title,
        'visitDate': visitDate,
        'note': note,
        'status': status,
        'customerId': customerId,
      };

  SiteVisitRequestModel copyWith({
    Object? title = const Object(),
    Object? visitDate = const Object(),
    Object? note = const Object(),
    Object? status = const Object(),
    Object? customerId = const Object()
  }) {
    return SiteVisitRequestModel(
      id: id,
      title: title == const Object() ? this.title : title as dynamic,
      visitDate: visitDate == const Object() ? this.visitDate : visitDate as dynamic,
      note: note == const Object() ? this.note : note as dynamic,
      status: status == const Object() ? this.status : status as dynamic,
      customerId: customerId == const Object() ? this.customerId : customerId as dynamic,
    );
  }
}
